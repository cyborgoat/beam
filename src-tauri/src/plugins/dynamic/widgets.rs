//! Desktop cards are opt-in per installation. The window label binds every IPC
//! call to one manifest declaration. Workers receive no Tauri or command RPC.
use super::*;
use crate::{db::Database, error_message};
use rusqlite::params;
use serde_json::json;
use std::sync::atomic::AtomicBool;

mod desktop;
use desktop::reconcile;
pub use desktop::*;

const PREFIX: &str = "widget-";
static HIDDEN: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WidgetSpec {
    id: String,
    title: String,
    description: String,
    storage_key: String,
}

pub(super) fn validate(manifest: &PluginManifest) -> Result<(), String> {
    let mut ids = HashSet::new();
    let label = |value: &str, max| {
        !value.trim().is_empty()
            && !value.chars().any(char::is_control)
            && value.chars().count() <= max
    };
    if manifest.widgets.len() > 8
        || manifest.widgets.iter().any(|w| {
            let key = &w.storage_key;
            !manifest.permissions.contains(&PluginPermission::Storage)
                || !valid_slug(&w.id)
                || !ids.insert(&w.id)
                || !label(&w.title, 48)
                || !label(&w.description, 160)
                || key.is_empty()
                || key.len() > 128
                || key.starts_with("draft:")
                || !key.bytes().enumerate().all(|(i, b)| {
                    b.is_ascii_alphanumeric() || b == b'_' || i > 0 && b".:-".contains(&b)
                })
        })
    {
        return Err("Invalid desktop widget declaration.".into());
    }
    Ok(())
}

#[derive(Serialize, Type)]
pub struct Placement {
    plugin: String,
    widget: String,
    small: bool,
    x: Option<i32>,
    y: Option<i32>,
}

impl Placement {
    fn label(&self) -> String {
        format!("{PREFIX}{}:{}", self.plugin, self.widget)
    }
}

fn saved(db: &Database) -> rusqlite::Result<Vec<Placement>> {
    let mut stmt =
        db.0.prepare("SELECT plugin,widget,small,x,y FROM desktop_widgets ORDER BY rowid")?;
    let rows = stmt.query_map([], |row| {
        Ok(Placement {
            plugin: row.get(0)?,
            widget: row.get(1)?,
            small: row.get(2)?,
            x: row.get(3)?,
            y: row.get(4)?,
        })
    })?;
    rows.collect()
}

fn provider<'a>(config: &'a Config, p: &Placement) -> Option<(&'a DynamicPlugin, &'a WidgetSpec)> {
    let plugin = config
        .plugins
        .iter()
        .find(|plugin| plugin.id() == p.plugin && config.enabled(*plugin))?;
    Some((
        plugin,
        plugin.manifest.widgets.iter().find(|w| w.id == p.widget)?,
    ))
}

#[tauri::command]
#[specta::specta]
pub fn desktop_widgets(window: WebviewWindow) -> Result<Vec<Placement>, String> {
    if window.label() != crate::preferences::WINDOW_LABEL {
        return Err("Open Settings to manage widgets.".into());
    }
    let index = window.state::<Index>();
    let db = index.db.lock().unwrap();
    saved(&db).map_err(error_message)
}

#[tauri::command]
#[specta::specta]
pub async fn configure_widget(
    window: WebviewWindow,
    plugin: String,
    widget: String,
    revision: u32,
    enabled: bool,
    small: bool,
    reset: bool,
) -> Result<(), String> {
    let p = Placement {
        plugin,
        widget,
        small,
        x: None,
        y: None,
    };
    if window.label() != crate::preferences::WINDOW_LABEL
        && (window.label() != p.label() || enabled)
    {
        return Err("Open Settings to manage widgets.".into());
    }
    let app = window.app_handle();
    {
        let index = app.state::<Index>();
        let db = index.db.lock().unwrap();
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        if enabled {
            if !provider(&config, &p).is_some_and(|(plugin, _)| plugin.fingerprint == revision) {
                return Err("Widget changed or unavailable.".into());
            }
            db.0.execute(
                "INSERT INTO desktop_widgets(plugin,widget,small) VALUES (?1,?2,?3)
                ON CONFLICT(plugin,widget) DO UPDATE SET small=?3,
                x=CASE WHEN ?4 THEN NULL ELSE x END, y=CASE WHEN ?4 THEN NULL ELSE y END",
                params![p.plugin, p.widget, small, reset],
            )
        } else {
            db.0.execute(
                "DELETE FROM desktop_widgets WHERE plugin=?1 AND widget=?2",
                params![p.plugin, p.widget],
            )
        }
        .map_err(error_message)?;
    }
    let _ = app.emit_to(
        crate::preferences::WINDOW_LABEL,
        "beam://widgets-changed",
        (),
    );
    reconcile(app)
}

pub(super) fn changed(app: &AppHandle, plugin: &str, key: &str) {
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    if let Some(p) = config.plugins.iter().find(|p| p.id() == plugin) {
        for w in p.manifest.widgets.iter().filter(|w| w.storage_key == key) {
            let _ = app.emit_to(
                format!("{PREFIX}{plugin}:{}", w.id),
                "beam://widget-refresh",
                (),
            );
        }
    }
}

#[derive(Serialize, Type)]
pub struct WidgetInput {
    pub plugin: String,
    pub spec: WidgetSpec,
    pub revision: u32,
    pub small: bool,
    pub code: String,
    pub record: Option<String>,
    pub preferences: HashMap<String, String>,
}

fn placement(window: &WebviewWindow, db: &Database) -> Result<Placement, String> {
    saved(db)
        .map_err(error_message)?
        .into_iter()
        .find(|p| p.label() == window.label() && !HIDDEN.load(Ordering::Relaxed))
        .ok_or_else(|| "Widget no longer enabled.".into())
}

#[tauri::command]
#[specta::specta]
pub async fn widget_input(window: WebviewWindow) -> Result<WidgetInput, String> {
    let index = window.state::<Index>();
    let db = index.db.lock().unwrap();
    let p = placement(&window, &db)?;
    let registry = window.state::<Registry>();
    let config = registry.config.read().unwrap();
    let (plugin, spec) = provider(&config, &p).ok_or("Widget unavailable.")?;
    let preferences = plugin
        .manifest
        .preferences
        .iter()
        .filter(|f| matches!(f.field_type.as_str(), "select" | "toggle" | "number"))
        .map(|f| {
            (
                f.key.clone(),
                config.options.get(&p.plugin, &f.key).to_owned(),
            )
        })
        .collect();
    Ok(WidgetInput {
        spec: spec.clone(),
        small: p.small,
        revision: plugin.fingerprint,
        code: plugin.read_bundle_code()?,
        record: db
            .plugin_kv_get(&p.plugin, &spec.storage_key)
            .map_err(error_message)?,
        preferences,
        plugin: p.plugin,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn widget_commit(
    window: WebviewWindow,
    revision: u32,
    before: Option<String>,
    after: String,
) -> Result<(), String> {
    let app = window.app_handle();
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let p = placement(&window, &db)?;
    let registry = app.state::<Registry>();
    let key = commit(&db, &registry, &p, revision, before, &after)?;
    drop(db);
    changed(app, &p.plugin, &key);
    agent::data_changed(app, &p.plugin, json!({}), json!({"changeType":"update"}));
    Ok(())
}

fn commit(
    db: &Database,
    registry: &Registry,
    p: &Placement,
    revision: u32,
    before: Option<String>,
    after: &str,
) -> Result<String, String> {
    let key = {
        let config = registry.config.read().unwrap();
        let (plugin, spec) = provider(&config, p)
            .filter(|(plugin, _)| plugin.fingerprint == revision)
            .ok_or("Widget changed.")?;
        plugin.read_bundle_code()?;
        spec.storage_key.clone()
    };
    if after.len() > MAX_KV_VALUE_BYTES {
        return Err("Widget data too large.".into());
    }
    if db.plugin_kv_get(&p.plugin, &key).map_err(error_message)? != before {
        return Err("The item changed. Try again.".into());
    }
    reminders::save(db, registry, &p.plugin, revision, &key, after)?;
    Ok(key)
}

#[tauri::command]
#[specta::specta]
pub fn widget_open(
    window: WebviewWindow,
    revision: u32,
    command_id: String,
    argument: Option<String>,
) -> Result<(), String> {
    let app = window.app_handle();
    let target = {
        let index = app.state::<Index>();
        let db = index.db.lock().unwrap();
        let p = placement(&window, &db)?;
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        let (plugin, _) = provider(&config, &p)
            .filter(|(plugin, _)| plugin.fingerprint == revision)
            .ok_or("Widget changed.")?;
        if !plugin.manifest.commands.iter().any(|c| {
            c.id == command_id && c.panel_id.is_none() && (argument.is_none() || c.accepts_argument)
        }) || config
            .options
            .commands
            .get(&format!("beam.{}/{}", p.plugin, command_id))
            .is_some_and(|o| !o.enabled)
        {
            return Err("Command unavailable.".into());
        }
        json!({"pluginId":p.plugin,"commandId":command_id,"title":plugin.name(),"icon":plugin.icon(),"argument":argument})
    };
    crate::show_launcher(app, false);
    app.emit_to("main", "beam://plugin-open", target)
        .map_err(error_message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widget_edits_are_scoped_versioned_and_opt_in() {
        let root = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            bundled_dir: root.path().join("bundled"),
            user_dir: root.path().join("installed"),
            data_dir: root.path().join("data"),
        };
        let dir = paths.user_dir.join("fixture");
        super::super::tests::write_sample_plugin(&dir, "fixture", "Fixture", "dist/index.js");
        let file = dir.join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        manifest["widgets"] = json!([{"id":"card","title":"Overview","description":"Latest items","storageKey":"items"}]);
        fs::write(file, manifest.to_string()).unwrap();
        let path = root.path().join("db");
        let mut db = Database::open(&path).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        assert!(saved(&db).unwrap().is_empty());
        db.0.execute(
            "INSERT INTO desktop_widgets VALUES ('fixture','card',1,-120,60)",
            [],
        )
        .unwrap();
        let p = saved(&Database::open(&path).unwrap()).unwrap().remove(0);
        assert!(p.small && p.x == Some(-120) && p.y == Some(60));
        let revision = provider(&registry.config.read().unwrap(), &p)
            .unwrap()
            .0
            .fingerprint;
        assert_eq!(
            commit(&db, &registry, &p, revision, None, "one").unwrap(),
            "items"
        );
        assert!(commit(&db, &registry, &p, revision, None, "lost").is_err());
        assert!(commit(
            &db,
            &registry,
            &p,
            revision.wrapping_add(1),
            Some("one".into()),
            "lost"
        )
        .is_err());
        registry
            .config
            .write()
            .unwrap()
            .disabled
            .push("fixture".into());
        assert!(provider(&registry.config.read().unwrap(), &p).is_none());
        registry.config.write().unwrap().disabled.clear();
        fs::write(dir.join("dist/index.js"), "// replacement").unwrap();
        assert!(commit(&db, &registry, &p, revision, Some("one".into()), "lost").is_err());
        assert_eq!(
            db.plugin_kv_get("fixture", "items").unwrap().as_deref(),
            Some("one")
        );
        remove_plugin(&registry, &mut db, "fixture", false, true).unwrap();
        assert!(saved(&db).unwrap().is_empty());
    }
}
