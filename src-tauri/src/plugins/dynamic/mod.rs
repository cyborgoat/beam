use std::{
    collections::{HashMap, HashSet},
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use notify::{Config as NotifyConfig, Event, PollWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use super::{
    CommandOptions, CommandRow, CommandSetting, Config, Control, Effect, Field,
    Invocation, Plugin, PluginMatch, PluginSettings, Registry,
};
use crate::{core::search::SearchScope, db::PluginFileRecord, index::Index};

const MAX_KV_VALUE_BYTES: usize = 2 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
const MAX_PACKAGE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_BUNDLE_BYTES: u64 = 4 * 1024 * 1024;
const PLUGIN_WATCH_DEBOUNCE: Duration = Duration::from_millis(250);
const PLUGIN_POLL_INTERVAL: Duration = Duration::from_secs(2);
pub(crate) const AI_ID: &str = "ai-chat";
pub(crate) mod history;
mod agent;
pub use agent::*;
const RESERVED_IDS: &[&str] = &["core"];
mod live;
pub use live::*;

static FILE_ID_COUNTER: AtomicU64 = AtomicU64::new(1);

mod aliases;
pub use aliases::AliasGroup;
mod manifest;
pub use manifest::*;
mod permissions;
pub use permissions::*;
mod notes;
pub use notes::*;
mod network;
pub use network::*;
mod clipboard;
pub use clipboard::*;
pub mod reminders;
pub(crate) mod drafts;
mod sampler;
pub use sampler::*;
pub(crate) mod widgets;
mod storage;
pub use storage::*;
mod watcher;
pub use watcher::*;
mod lifecycle;
pub use lifecycle::*;
mod catalog;
pub use catalog::*;
mod showcase;
pub use showcase::*;
mod package;
use package::*;
#[derive(Serialize, Type)]
pub struct PluginBundle {
    pub has_widgets: bool,
    pub tools: bool,
    pub window_open: bool,
    pub presentation: Option<PluginPresentation>,
    pub plugin_id: String,
    pub name: String,
    pub icon: String,
    pub version: String,
    pub revision: u32,
    pub permissions: Vec<PluginPermission>,
    pub preferences: HashMap<String, String>,
    pub connection_profiles: Vec<String>,
    pub profile_id: Option<String>,
    pub code: String,
}

fn next_file_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let seq = FILE_ID_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{nanos:x}-{seq:x}")
}

#[tauri::command]
#[specta::specta]
pub fn open_plugin_settings_action(
    app: AppHandle,
    window: WebviewWindow,
    plugin_id: String,
    revision: u32,
) -> Result<(), String> {
    if window.label() != crate::preferences::WINDOW_LABEL {
        return Err("Open this action from Settings.".into());
    }
    let target = {
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        let plugin = config
            .plugins
            .iter()
            .find(|p| p.id() == plugin_id && p.fingerprint == revision && config.enabled(*p))
            .ok_or("Plugin changed or disabled. Reopen its settings.")?;
        let action = plugin.manifest.settings_action.as_ref().ok_or("Action unavailable.")?;
        serde_json::json!({
            "pluginId": plugin_id, "commandId": action.command_id, "title": plugin.name(),
            "icon": plugin.icon(), "argument": null
        })
    };
    crate::show_launcher(&app, false);
    app.emit_to("main", "beam://plugin-open", target).map_err(crate::error_message)
}

#[tauri::command]
#[specta::specta]
pub fn plugin_load_bundle(
    app: AppHandle,
    plugin_id: String,
    command_id: String,
) -> Result<PluginBundle, String> {
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    let plugin = config
        .plugins
        .iter()
        .find(|p| p.manifest.id == plugin_id)
        .ok_or("Plugin unavailable.")?;
    if !config.enabled(plugin) {
        return Err("Plugin is disabled.".into());
    }
    let full_cmd_id = format!("beam.{plugin_id}/{command_id}");
    let settings_action = plugin.manifest.settings_action.as_ref()
        .is_some_and(|action| action.command_id == command_id);
    if plugin.manifest.settings_view.as_deref() != Some(&command_id) && !settings_action && !plugin.manifest.commands.iter().any(|c| c.id == command_id) {
        return Err("Plugin command unavailable.".into());
    }
    if let Some(opts) = config.options.commands.get(&full_cmd_id) {
        if !opts.enabled {
            return Err("Plugin command is disabled.".into());
        }
    }
    let code = plugin.read_bundle_code()?;
    let preferences = plugin.manifest.preferences.iter()
        .map(|spec| (spec.key.clone(), config.options.get(&plugin_id, &spec.key).to_owned()))
        .collect();
    let profiles = config.options.profiles.get(&plugin_id);
    Ok(PluginBundle {
        has_widgets: !plugin.manifest.widgets.is_empty(),
        tools: plugin.manifest.tools,
        connection_profiles: profiles.into_iter().flatten().map(|p| p.name.clone()).collect(),
        profile_id: config.options.profile(&plugin_id).map(|p| p.id.clone()),
        window_open: plugin.manifest.presentation.is_some()
            && app.get_webview_window(&format!("{}{plugin_id}", crate::editor_windows::PREFIX)).is_some(),
        presentation: plugin.manifest.presentation.clone(),
        plugin_id: plugin.manifest.id.clone(),
        name: plugin.manifest.name.clone(),
        icon: plugin.manifest.icon.clone(),
        version: plugin.manifest.version.clone(),
        revision: plugin.fingerprint,
        permissions: plugin.manifest.permissions.clone(),
        preferences,
        code,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;
    use tempfile::tempdir;

    #[test]
    fn registry_defaults_and_asset_boundaries() {
        for value in ["", " "] {
            assert_eq!(registry_url(value).unwrap().as_str(), "https://beam.x21labs.com/plugins/catalog.json");
        }
        let registry = registry_url("https://example.org/plugins/catalog.json").unwrap();
        assert_eq!(
            registry_asset(&registry, "fixture.beam-plugin").unwrap(),
            "https://example.org/plugins/fixture.beam-plugin"
        );
        assert!(registry_asset(&registry, "https://other.example/test.beam-plugin").is_err());
        assert!(registry_url("http://example.org").is_err());
        #[cfg(debug_assertions)]
        {
            let local = registry_url(DEV_CATALOG).unwrap();
            assert_eq!(
                registry_asset(&local, "/plugins/fixture/v1.0.0/fixture.beam-plugin").unwrap(),
                "http://localhost:3000/plugins/fixture/v1.0.0/fixture.beam-plugin"
            );
            assert!(registry_asset(&local, "http://localhost:4000/test.beam-plugin").is_err());
        }
    }

    pub(super) fn write_sample_plugin(dir: &Path, id: &str, name: &str, entry: &str) {
        fs::create_dir_all(dir.join("dist")).unwrap();
        fs::write(dir.join("dist/index.js"), "console.log('ok');").unwrap();
        let manifest = format!(
            r#"{{
              "apiVersion": 1,
              "id": "{id}",
              "name": "{name}",
              "version": "1.0.0",
              "description": "Test plugin",
              "icon": "check-square",
              "entry": "{entry}",
              "permissions": ["storage", "files:pick"],
              "preferences": [
                {{ "group": "General", "key": "default_list", "label": "Default list", "type": "text", "default": "Inbox" }}
              ],
              "commands": [
                {{ "id": "list", "name": "My Records", "subtitle": "Tasks", "keywords": ["fixture"] }}
              ]
            }}"#
        );
        fs::write(dir.join("manifest.json"), manifest).unwrap();
    }

    #[test]
    fn only_single_command_plugins_have_an_implicit_entry() {
        let dir = tempdir().unwrap();
        write_sample_plugin(dir.path(), "fixture", "Records", "dist/index.js");
        let file = dir.path().join("manifest.json");
        let mut manifest: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        let search = |config: &Config| {
            let plugin = load_plugin_dir(dir.path(), PluginSource::User).unwrap();
            let mut rows = Vec::new();
            plugin.search("Records", SearchScope::All, config, &mut rows);
            rows
        };
        let mut config = Config::default();
        let rows = search(&config);
        assert_eq!(rows.len(), 1);
        assert!(rows[0].plugin_match == Some(PluginMatch::Entry));
        manifest["commands"].as_array_mut().unwrap().push(serde_json::json!({
            "id": "add", "name": "Add Record"
        }));
        fs::write(&file, manifest.to_string()).unwrap();
        let rows = search(&config);
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|r| r.plugin_match == Some(PluginMatch::Command)));

        manifest["primaryCommand"] = "add".into();
        fs::write(&file, manifest.to_string()).unwrap();
        assert!(search(&config)[1].plugin_match == Some(PluginMatch::Entry));
        config.options.commands.entry("beam.fixture/add".into()).or_default().enabled = false;
        let rows = search(&config);
        assert_eq!(rows.len(), 1);
        assert!(rows[0].plugin_match == Some(PluginMatch::Command));
    }

    #[test]
    fn alternate_panel_name_does_not_send_an_argument_to_a_sibling_shortcut() {
        let dir = tempdir().unwrap();
        write_sample_plugin(dir.path(), "fixture", "Records", "dist/index.js");
        let file = dir.path().join("manifest.json");
        let mut manifest: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        manifest["presentation"] = serde_json::json!({
            "mode": "detachable", "window": {"layout": "tabs", "width": 900, "height": 720, "minWidth": 560, "minHeight": 420},
            "newTabCommand": "panel", "openTabCommand": "panel"
        });
        manifest["primaryCommand"] = "panel".into();
        manifest["alternateNames"] = serde_json::json!(["Rec Desk"]);
        manifest["commands"] = serde_json::json!([
            {"id": "panel", "name": "Records", "panelId": "desk"},
            {"id": "add", "name": "Create Record", "alias": "rec"}
        ]);
        fs::write(file, manifest.to_string()).unwrap();
        let plugin = load_plugin_dir(dir.path(), PluginSource::Builtin).unwrap();
        let mut config = Config::default();
        for cmd in plugin.commands() {
            config.options.commands.insert(cmd.id, cmd.options);
        }
        for (query, command) in [("Rec Desk", "panel"), ("records", "panel"), ("rec desk lamp", "add")] {
            let mut rows = Vec::new();
            plugin.search(query, SearchScope::All, &config, &mut rows);
            let exact: Vec<_> = rows.iter()
                .filter(|row| row.exact || row.plugin_match == Some(PluginMatch::Entry)).collect();
            assert_eq!(exact.len(), 1, "{query}");
            assert_eq!(exact[0].id, plugin.command_full_id(command));
            assert_eq!(exact[0].exact, command == "add");
            assert_eq!(exact[0].alias_hint.as_deref(), (command == "add").then_some("rec"));
        }
    }

    #[test]
    fn validates_settings_action_outside_launcher_commands() {
        let dir = tempdir().unwrap();
        write_sample_plugin(dir.path(), "sample", "Sample", "dist/index.js");
        let path = dir.path().join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        manifest["settingsAction"] = serde_json::json!({
            "commandId": "manage", "label": "Manage", "description": "Open the editor."
        });
        fs::write(&path, manifest.to_string()).unwrap();
        let plugin = load_plugin_dir(dir.path(), PluginSource::User).unwrap();
        assert_eq!(plugin.commands().len(), 1);
        assert_eq!(plugin.manifest.settings_action.unwrap().command_id, "manage");
        for id in ["list", "../invalid"] {
            manifest["settingsAction"]["commandId"] = id.into();
            fs::write(&path, manifest.to_string()).unwrap();
            assert!(load_plugin_dir(dir.path(), PluginSource::User).is_err());
        }
    }

    #[test]
    fn validates_search_example_metadata() {
        let dir = tempdir().unwrap();
        write_sample_plugin(dir.path(), "sample", "Sample", "dist/index.js");
        let path = dir.path().join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let valid = serde_json::json!({"commandId":"list","argument":"groceries","description":"Press Enter.", "preview":{"kind":"task","text":"groceries"}});
        for (key, value) in [
            ("commandId", "missing".into()),
            ("argument", "x".repeat(224)),
            ("description", " ".into()),
        ] {
            manifest["searchExample"] = valid.clone();
            manifest["searchExample"][key] = value.into();
            fs::write(&path, manifest.to_string()).unwrap();
            assert!(load_plugin_dir(dir.path(), PluginSource::User).is_err());
        }
        manifest["searchExample"] = valid;
        fs::write(&path, manifest.to_string()).unwrap();
        let plugin = load_plugin_dir(dir.path(), PluginSource::User).unwrap();
        let mut config = Config::default();
        let id = plugin.commands()[0].id.clone();
        config
            .options
            .commands
            .insert(id.clone(), CommandOptions::default());
        assert_eq!(plugin.search_example(&config).unwrap().input, "My Records");
        assert!(plugin.search_example(&config).unwrap().preview.is_none());
        config.options.commands.get_mut(&id).unwrap().alias = "tasks".into();
        assert_eq!(
            plugin.search_example(&config).unwrap().input,
            "tasks groceries"
        );
    }

    #[test]
    fn rejects_reserved_ids_and_entry_traversal() {
        let dir = tempdir().unwrap();
        let bad_id = dir.path().join("reserved");
        write_sample_plugin(&bad_id, "core", "Fixture", "dist/index.js");
        assert!(load_plugin_dir(&bad_id, PluginSource::User).is_err());

        let traversal = dir.path().join("trav");
        write_sample_plugin(&traversal, "sample", "Sample", "../secret.js");
        assert!(load_plugin_dir(&traversal, PluginSource::User).is_err());
    }

    #[test]
    fn user_plugin_overrides_bundled_plugin_and_falls_back_when_removed() {
        let dir = tempdir().unwrap();
        let paths = PluginPaths {
            bundled_dir: dir.path().join("bundled"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        write_sample_plugin(
            &paths.bundled_dir.join("fixture"),
            "fixture",
            "Bundled Record",
            "dist/index.js",
        );
        let (plugins, errors) = discover_plugins(&paths);
        assert!(errors.is_empty());
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].manifest.name, "Bundled Record");
        assert_eq!(plugins[0].source, PluginSource::Bundled);
        assert!(!plugins[0].overriding_bundled);

        write_sample_plugin(
            &paths.user_dir.join("fixture"),
            "fixture",
            "Hot-Swapped Record",
            "dist/index.js",
        );
        let (plugins, errors) = discover_plugins(&paths);
        assert!(errors.is_empty());
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].manifest.name, "Hot-Swapped Record");
        assert_eq!(plugins[0].source, PluginSource::User);
        assert!(plugins[0].overriding_bundled);

        fs::remove_dir_all(paths.user_dir.join("fixture")).unwrap();
        let (plugins, _) = discover_plugins(&paths);
        assert_eq!(plugins[0].manifest.name, "Bundled Record");
        assert_eq!(plugins[0].source, PluginSource::Bundled);
    }

    #[test]
    fn installed_preferences_persist_and_reset_without_changing_content() {
        use crate::plugins::{apply_change, PluginChange};
        let dir = tempdir().unwrap();
        let paths = PluginPaths {
            bundled_dir: dir.path().join("bundled"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        write_sample_plugin(
            &paths.user_dir.join("fixture"),
            "fixture",
            "Sample",
            "dist/index.js",
        );
        let mut db = Database::open(&dir.path().join("test.sqlite")).unwrap();
        db.plugin_kv_set("fixture", "items", "saved").unwrap();
        let registry = Registry::with_paths(&db, paths.clone()).unwrap();
        apply_change(
            &registry,
            &mut db,
            PluginChange::Set {
                profile_id: None,
                id: "fixture".into(),
                key: "default_list".into(),
                value: "Personal".into(),
            },
        )
        .unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        let value = || {
            let config = registry.config.read().unwrap();
            config.options.get("fixture", "default_list").to_owned()
        };
        assert_eq!(value(), "Personal");
        apply_change(
            &registry,
            &mut db,
            PluginChange::Reset { id: "fixture".into() },
        )
        .unwrap();
        assert_eq!(value(), "Inbox");
        assert_eq!(db.plugin_kv_get("fixture", "items").unwrap().as_deref(), Some("saved"));
    }

    #[test]
    fn removal_persists_until_reinstall_and_restore_keeps_data() {
        let dir = tempdir().unwrap();
        let paths = PluginPaths {
            bundled_dir: dir.path().join("bundled"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let file = dir.path().join("beam.sqlite");
        let mut db = Database::open(&file).unwrap();
        write_sample_plugin(
            &paths.bundled_dir.join("fixture"),
            "fixture",
            "Record",
            "dist/index.js",
        );
        let data = paths.data_dir.join("fixture");
        fs::create_dir_all(&data).unwrap();
        db.plugin_kv_set("fixture", "items", "[]").unwrap();
        for (purge, hide) in [(false, false), (false, true), (true, true)] {
            write_sample_plugin(
                &paths.user_dir.join("fixture"),
                "fixture",
                "Override",
                "dist/index.js",
            );
            db.clear_plugin_uninstalled("fixture").unwrap();
            let registry = Registry::with_paths(&db, paths.clone()).unwrap();
            assert!(registry.is_plugin_installed("fixture"));
            remove_plugin(&registry, &mut db, "fixture", purge, hide).unwrap();
            assert!(!paths.user_dir.join("fixture").exists());
            db = Database::open(&file).unwrap();
            let reopened = Registry::with_paths(&db, paths.clone()).unwrap();
            assert_eq!(reopened.is_plugin_installed("fixture"), !hide);
            assert_eq!(data.exists(), !purge);
            assert_eq!(db.plugin_kv_get("fixture", "items").unwrap().is_some(), !purge);
        }
    }

    #[test]
    fn kv_and_files_are_isolated_per_plugin() {
        let dir = tempdir().unwrap();
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        db.plugin_kv_set("fixture", "items", "[1,2]").unwrap();
        db.plugin_kv_set("other", "items", "[9]").unwrap();
        assert_eq!(
            db.plugin_kv_get("fixture", "items").unwrap().as_deref(),
            Some("[1,2]")
        );
        assert_eq!(
            db.plugin_kv_get("other", "items").unwrap().as_deref(),
            Some("[9]")
        );
        assert_eq!(db.plugin_kv_list("fixture").unwrap(), vec!["items".to_owned()]);

        db.plugin_file_insert(&PluginFileRecord {
            id: "f1".into(),
            plugin_id: "fixture".into(),
            name: "spec.pdf".into(),
            rel_path: "f1-spec.pdf".into(),
            size_bytes: 1024,
            created_at: 100,
        })
        .unwrap();
        assert!(db.plugin_file_get("other", "f1").unwrap().is_none());
        assert!(db.plugin_file_get("fixture", "f1").unwrap().is_some());

        let paths = PluginPaths {
            bundled_dir: dir.path().join("bundled"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        write_sample_plugin(
            &paths.user_dir.join("fixture"),
            "fixture",
            "Record",
            "dist/index.js",
        );
        let registry = Registry::with_paths(&db, paths).unwrap();
        remove_plugin(&registry, &mut db, "fixture", true, true).unwrap();
        assert_eq!(
            db.0.query_row(
                "SELECT count(*) FROM uninstalled_plugins WHERE id='fixture'",
                [],
                |row| row.get::<_, i32>(0)
            )
            .unwrap(),
            1
        );
        assert!(db.plugin_file_get("fixture", "f1").unwrap().is_none());
        assert!(db.plugin_kv_get("fixture", "items").unwrap().is_none());
        assert_eq!(
            db.plugin_kv_get("other", "items").unwrap().as_deref(),
            Some("[9]")
        );
    }
}
