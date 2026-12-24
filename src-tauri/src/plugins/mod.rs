mod profiles;
mod settings;
use settings::*;
mod registry;
use registry::*;
#[path = "native/calculator.rs"]
pub mod calculator;
mod image_resource;
pub mod dynamic;
#[path = "native/quicklinks.rs"]
pub mod quicklinks;
use crate::{
    core::search::{MatchTier, SearchResponse, SearchScope},
    db::Database,
    index::Index,
    preferences::PreferencesSection,
};
use dynamic::{DynamicPlugin, PluginLoadError, PluginPaths, PluginSource};
use quicklinks::{Quicklink, Quicklinks};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::RwLock;
use tauri::{AppHandle, Emitter, Manager};

mod results;
pub use results::LauncherResponse;

pub(crate) struct SearchCandidates {
    indexed: SearchResponse,
    commands: Vec<CommandRow>,
}

impl SearchCandidates {
    // Invocation validation and pinned commands still see all eligible commands.
    pub fn limit_commands(&mut self) {
        let mut commands = 0;
        self.commands.retain(|row| {
            if row.exact || row.alias_hint.is_some() || row.kind != RowKind::Command {
                return true;
            }
            commands += 1;
            commands <= 20
        });
    }

    pub fn retain_explicit_commands(&mut self) {
        self.commands
            .retain(|row| row.kind == RowKind::Web || row.exact || row.alias_hint.is_some());
    }
}

#[derive(Serialize, Type, PartialEq)]
#[serde(rename_all = "snake_case")]
enum RowKind {
    Command,
    Instant,
    Web,
}

#[derive(Clone, Copy, Serialize, Type, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum PluginMatch {
    Entry,
    Command,
}

#[derive(Serialize, Type)]
struct CommandRow {
    id: String,
    plugin: String,
    source: PluginSource,
    group: String,
    icon: String,
    #[serde(skip)]
    exact: bool,
    alias_hint: Option<String>,
    plugin_match: Option<PluginMatch>,
    #[serde(skip)]
    match_tier: MatchTier,
    kind: RowKind,
    name: String,
    subtitle: String,
    version: u32,
    actions: Vec<CommandAction>,
}
#[derive(Serialize, Type)]
struct CommandAction {
    id: String,
    label: String,
}

#[derive(Deserialize, Type)]
pub struct Invocation {
    id: String,
    action: String,
    version: u32,
    query: String,
    scope: SearchScope,
    argument: Option<String>,
}

#[derive(Serialize, Type)]
#[serde(rename_all = "snake_case", tag = "kind", content = "value")]
pub enum Outcome {
    Done,
    Copy {
        text: String,
        hide: bool,
    },
    Prompt(String),
    OpenView {
        plugin_id: String,
        command_id: String,
        title: String,
        icon: String,
        argument: Option<String>,
    },
}
enum Effect {
    OpenPanel {
        plugin_id: String,
        command_id: String,
        revision: u32,
        panel_id: String,
        title: String,
    },
    Settings(PreferencesSection),
    Url(String),
    Copy {
        text: String,
        hide: bool,
    },
    Prompt(String),
    OpenView {
        plugin_id: String,
        command_id: String,
        title: String,
        icon: String,
        argument: Option<String>,
    },
}

trait Plugin: Send + Sync {
    fn id(&self) -> &str;
    fn name(&self) -> &str;
    fn icon(&self) -> &str {
        "puzzle"
    }
    fn description(&self) -> &str {
        ""
    }
    fn search_example(&self, _config: &Config) -> Option<dynamic::UsageExample> {
        None
    }
    fn fields(&self) -> Vec<Field> {
        vec![]
    }
    fn commands(&self) -> Vec<CommandSetting> {
        vec![]
    }
    fn validate(&self, _key: &str, _value: &str) -> Result<(), String> {
        Ok(())
    }
    fn optional(&self) -> bool {
        true
    }
    fn search(&self, query: &str, scope: SearchScope, config: &Config, rows: &mut Vec<CommandRow>);
    fn run(&self, config: &Config, request: &Invocation) -> Result<Effect, String>;
    fn row(&self, key: &str, name: &str, subtitle: &str, label: &str) -> CommandRow {
        CommandRow {
            id: format!("beam.{}/{key}", self.id()),
            plugin: self.id().into(),
            source: PluginSource::Builtin,
            group: self.name().into(),
            icon: self.icon().into(),
            exact: false,
            alias_hint: None,
            plugin_match: None,
            match_tier: MatchTier::Path,
            kind: RowKind::Command,
            name: name.into(),
            subtitle: subtitle.into(),
            version: 0,
            actions: vec![CommandAction {
                id: "run".into(),
                label: label.into(),
            }],
        }
    }
}

fn matches_terms(query: &str, terms: &str) -> bool {
    matches_lowercase_terms(&query.to_lowercase(), &terms.to_lowercase())
}

fn matches_lowercase_terms(query: &str, terms: &str) -> bool {
    query.split_whitespace().all(|word| {
        let mut chars = terms.chars();
        terms.contains(word)
            || (word.chars().count() >= 3 && word.chars().all(|c| chars.any(|other| other == c)))
    })
}
mod settings_search;
struct Core;
impl Plugin for Core {
    fn id(&self) -> &str {
        "core"
    }
    fn name(&self) -> &str {
        "Beam"
    }
    fn optional(&self) -> bool {
        false
    }
    fn search(&self, query: &str, scope: SearchScope, config: &Config, rows: &mut Vec<CommandRow>) {
        if matches!(scope, SearchScope::All | SearchScope::Apps) {
            settings_search::search(query, config, rows);
        }
        let url = crate::normalize_browser_url(query).is_some();
        let (verb, subtitle, label) = if url {
            ("Open", "Default browser", "Open in Browser")
        } else {
            ("Search Web for", "Google in your browser", "Search Web")
        };
        let mut row = self.row("web", &format!("{verb} “{query}”"), subtitle, label);
        row.kind = RowKind::Web;
        rows.push(row);
    }
    fn run(&self, _: &Config, request: &Invocation) -> Result<Effect, String> {
        match request.id.as_str() {
            "beam.core/web" => crate::browser_target(&request.query).map(Effect::Url),
            id => settings_search::section(id)
                .map(Effect::Settings)
                .ok_or_else(|| "Unknown command".into()),
        }
    }
}

pub use registry::{PluginNotification, Registry};

#[tauri::command]
#[specta::specta]
pub async fn run_command(app: AppHandle, request: Invocation) -> Result<Outcome, String> {
    match app.state::<Registry>().resolve(&request)? {
        Effect::OpenPanel {
            plugin_id,
            command_id,
            revision,
            panel_id,
            title,
        } => {
            let payload = serde_json::json!({
                "tab": { "panel": true, "documentId": panel_id, "title": title, "dirty": false }
            });
            crate::editor_windows::open_tab(
                &app,
                plugin_id,
                command_id,
                revision,
                payload.to_string(),
                false,
                false,
            )
            .await?;
        }
        Effect::Settings(section) => crate::preferences::open_preferences(app.clone(), section)?,
        Effect::Url(url) => {
            crate::open_browser(app.clone(), url).await?;
            crate::hide_launcher(&app);
        }
        Effect::Copy { text, hide } => return Ok(Outcome::Copy { text, hide }),
        Effect::Prompt(label) => return Ok(Outcome::Prompt(label)),
        Effect::OpenView {
            plugin_id,
            command_id,
            title,
            icon,
            argument,
        } => {
            return Ok(Outcome::OpenView {
                plugin_id,
                command_id,
                title,
                icon,
                argument,
            });
        }
    }
    Ok(Outcome::Done)
}

#[derive(Serialize, Type)]
struct ModuleInfo {
    settings_action: Option<dynamic::PluginSettingsAction>,
    search_example: Option<dynamic::UsageExample>,
    alias_group: Option<dynamic::AliasGroup>,
    icon: String,
    description: String,
    fields: Vec<Field>,
    commands: Vec<CommandSetting>,
    id: String,
    name: String,
    enabled: bool,
    source: PluginSource,
    version: Option<String>,
    overriding_bundled: bool,
    permissions: Vec<String>,
    network_domains: Vec<String>,
    oauth: Option<dynamic::OAuthConfig>,
    plugin_revision: u32,
}
#[derive(Serialize, Type)]
pub struct PluginSettings {
    modules: Vec<ModuleInfo>,
    links: Vec<Quicklink>,
    plugin_errors: Vec<PluginLoadError>,
    plugins_dir: String,
}
#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PluginChange {
    CreateProfile {
        id: String,
        revision: u32,
        name: String,
        values: std::collections::HashMap<String, String>,
        api_key: String,
    },
    Profile {
        id: String,
        profile_id: Option<String>,
        operation: String,
        name: String,
    },
    Set {
        id: String,
        profile_id: Option<String>,
        key: String,
        value: String,
    },
    Command {
        id: String,
        options: CommandOptions,
    },
    GroupAlias {
        id: String,
        alias: String,
    },
    Subcommands {
        id: String,
        command: String,
        aliases: Vec<String>,
    },
    Reset {
        id: String,
    },
    Toggle {
        id: String,
        enabled: bool,
    },
    Save {
        link: Quicklink,
    },
    Delete {
        id: u32,
        version: u32,
    },
}

#[tauri::command]
#[specta::specta]
pub fn plugin_settings(registry: tauri::State<Registry>) -> PluginSettings {
    registry.settings(&registry.config.read().unwrap())
}

#[tauri::command]
#[specta::specta]
pub async fn update_plugins(
    app: AppHandle,
    window: tauri::WebviewWindow,
    change: PluginChange,
) -> Result<PluginSettings, String> {
    let index = app.state::<Index>();
    let registry = app.state::<Registry>();
    let id = match &change {
        PluginChange::CreateProfile { id, .. } => {
            if window.label() != "preferences" {
                return Err("Open plugin settings to create a profile.".into());
            }
            id.clone()
        }
        PluginChange::Command { id, .. } => id
            .trim_start_matches("beam.")
            .split('/')
            .next()
            .unwrap_or("")
            .to_owned(),
        PluginChange::Toggle { id, .. }
        | PluginChange::Profile { id, .. }
        | PluginChange::Set { id, .. }
        | PluginChange::GroupAlias { id, .. }
        | PluginChange::Subcommands { id, .. }
        | PluginChange::Reset { id } => id.clone(),
        _ => "quicklinks".to_owned(),
    };
    let settings = apply_change(&registry, &mut index.db.lock().unwrap(), change)?;
    registry.notify(&app, &id, "preferences");
    Ok(settings)
}

fn apply_change(
    registry: &Registry,
    db: &mut Database,
    change: PluginChange,
) -> Result<PluginSettings, String> {
    let plugins_snapshot: Vec<DynamicPlugin> = registry.config.read().unwrap().plugins.clone();
    let find_optional = |id: &str| -> Option<&dyn Plugin> {
        registry
            .modules
            .iter()
            .map(|m| m.as_ref())
            .chain(plugins_snapshot.iter().map(|p| p as &dyn Plugin))
            .find(|m| m.optional() && m.id() == id)
    };
    let transaction = db.0.transaction().map_err(crate::error_message)?;
    let mut cleanup = None;
    let mut new_key = None;
    match change {
        PluginChange::CreateProfile {
            id,
            revision,
            name,
            values,
            api_key,
        } => {
            let config = registry.config.read().unwrap();
            let plugin = config
                .plugins
                .iter()
                .find(|p| p.id() == id && p.fingerprint == revision)
                .ok_or("Plugin changed. Reopen Settings and try again.")?;
            let endpoint = plugin
                .manifest
                .network_endpoint_preference
                .as_ref()
                .ok_or("Profiles unavailable.")?;
            if !values.contains_key(endpoint) {
                return Err("Enter a connection URL.".into());
            }
            for field in &plugin.manifest.preferences {
                if field.field_type == "text"
                    && field.default.is_empty()
                    && !values.contains_key(&field.key)
                {
                    return Err(format!("Enter a value for {}.", field.label));
                }
            }
            if values
                .get("network.proxy")
                .is_some_and(|v| v.trim() == "Custom")
                && !values.contains_key("network.proxyUrl")
            {
                return Err("Enter a proxy URL.".into());
            }
            let profile = config
                .options
                .change_profile(&transaction, &id, "create", None, &name)?
                .ok_or("Could not create profile.")?;
            for (key, value) in values {
                settings::set_field(&transaction, plugin, Some(&profile), &key, value.trim())?;
            }
            if !api_key.trim().is_empty() {
                new_key = Some((id, revision, profile.slot(), api_key));
            }
        }
        PluginChange::Profile {
            id,
            profile_id,
            operation,
            name,
        } => {
            if operation == "create" {
                return Err("Save the new profile with its connection settings.".into());
            }
            let config = registry.config.read().unwrap();
            if let Some(removed) = config.options.change_profile(
                &transaction,
                &id,
                &operation,
                profile_id.as_deref(),
                &name,
            )? {
                cleanup = Some((id, vec![removed.slot()]));
            }
        }
        PluginChange::Set {
            id,
            key,
            value,
            profile_id,
        } => {
            let module = find_optional(&id).ok_or("Unknown plugin")?;
            let config = registry.config.read().unwrap();
            if config.options.profiles.get(&id).is_some_and(Vec::is_empty) {
                return Err("Create a connection profile first.".into());
            }
            if config.options.profile(&id).map(|p| &p.id) != profile_id.as_ref() {
                return Err("The active profile changed. Try again.".into());
            }
            settings::set_field(
                &transaction,
                module,
                config.options.profile(&id),
                &key,
                value.trim(),
            )?;
            if config.options.get(&id, &key) != value.trim()
                && module
                    .fields()
                    .iter()
                    .any(|f| f.key == key && matches!(f.control, Control::Endpoint))
            {
                if let Some(profile) = config.options.profile(&id) {
                    cleanup = Some((id, vec![profile.slot()]));
                }
            }
        }
        PluginChange::Command { id, options } => {
            let exists = registry
                .modules
                .iter()
                .map(|m| m.as_ref())
                .chain(plugins_snapshot.iter().filter(|p| p.manifest.alias_group.is_none()).map(|p| p as &dyn Plugin))
                .flat_map(|m| m.commands())
                .any(|cmd| cmd.id == id);
            if !exists {
                return Err("Unknown command".into());
            }
            options.save(&transaction, &id)?;
        }
        PluginChange::GroupAlias { id, alias } => {
            if !plugins_snapshot.iter().any(|p| p.id() == id && p.manifest.alias_group.is_some()) {
                return Err("Unknown alias group.".into());
            }
            let alias = alias.trim().to_ascii_lowercase();
            CommandOptions::validate_alias(&alias)?;
            transaction.execute(
                "INSERT OR REPLACE INTO command_subaliases(plugin, command, aliases) VALUES(?1,'',?2)",
                rusqlite::params![id, alias],
            ).map_err(crate::error_message)?;
        }
        PluginChange::Subcommands { id, command, aliases } => {
            let mut group = registry.config.read().unwrap().alias_groups
                .get(&id).cloned().ok_or("Unknown alias group.")?;
            let tokens = group.subcommands.get_mut(&command).ok_or("Unknown grouped command.")?;
            *tokens = aliases;
            group.validate_tokens()?;
            transaction.execute(
                "INSERT OR REPLACE INTO command_subaliases(plugin, command, aliases) VALUES(?1,?2,?3)",
                rusqlite::params![id, command, group.subcommands[&command].join(" ").to_ascii_lowercase()],
            ).map_err(crate::error_message)?;
        }
        PluginChange::Reset { id } => {
            if let Some(profiles) = registry.config.read().unwrap().options.profiles.get(&id) {
                cleanup = Some((id.clone(), profiles.iter().map(|p| p.slot()).collect()));
            }
            if find_optional(&id).is_none() {
                return Err("Unknown plugin".into());
            }
            transaction
                .execute("DELETE FROM command_subaliases WHERE plugin=?1", [&id])
                .map_err(crate::error_message)?;
            transaction
                .execute("DELETE FROM plugin_preferences WHERE module=?1", [&id])
                .map_err(crate::error_message)?;
            transaction
                .execute(
                    "DELETE FROM command_preferences WHERE instr(id,?1)=1",
                    [format!("beam.{id}/")],
                )
                .map_err(crate::error_message)?;
            if id == "quicklinks" {
                let starter = Quicklink::wikipedia();
                let config = registry.config.read().unwrap();
                if let Some(saved) = config.links.iter().find(|link| link.url == starter.url) {
                    starter
                        .options
                        .save(&transaction, &format!("beam.quicklinks/{}", saved.id))?;
                } else {
                    starter.save(&transaction)?;
                }
            }
            transaction
                .execute("DELETE FROM disabled_plugins WHERE id=?1", [id])
                .map_err(crate::error_message)?;
        }
        PluginChange::Toggle { id, enabled } => {
            if find_optional(&id).is_none() {
                return Err("Unknown plugin".into());
            }
            let sql = if enabled {
                "DELETE FROM disabled_plugins WHERE id=?1"
            } else {
                "INSERT OR IGNORE INTO disabled_plugins VALUES (?1)"
            };
            transaction
                .execute(sql, [id])
                .map_err(crate::error_message)?;
        }
        PluginChange::Save { link } => link.save(&transaction)?,
        PluginChange::Delete { id, version } => {
            if transaction
                .execute(
                    "DELETE FROM quicklinks WHERE id=?1 AND version=?2",
                    [id, version],
                )
                .map_err(crate::error_message)?
                == 0
            {
                return Err("Quicklink has changed".into());
            }
            transaction
                .execute(
                    "DELETE FROM command_preferences WHERE id=?1",
                    [format!("beam.quicklinks/{id}")],
                )
                .map_err(crate::error_message)?;
            transaction
                .execute("DELETE FROM quicklink_details WHERE id=?1", [id])
                .map_err(crate::error_message)?;
        }
    }
    transaction
        .execute(
            "DELETE FROM quicklink_icons WHERE key NOT IN (SELECT icon FROM quicklink_details)",
            [],
        )
        .map_err(crate::error_message)?;
    let errors = registry.config.read().unwrap().plugin_errors.clone();
    let mut next = Config::from_snapshot(&transaction, &registry.modules, plugins_snapshot, errors)
        .map_err(crate::error_message)?;
    if let Some((id, _, _, _)) = &new_key {
        next.options
            .mark_profile_keys(&transaction, id, true, true)?;
    }
    if let Some((id, slots)) = &cleanup {
        if next
            .options
            .profile(id)
            .is_some_and(|p| slots.contains(&p.slot()))
        {
            next.options
                .mark_profile_keys(&transaction, id, true, false)?;
        }
    }
    let settings = registry.settings(&next);
    settings.alias_owners()?;
    // Only write the new, unique credential slot once the complete draft validates.
    if let Some((id, revision, slot, key)) = &new_key {
        dynamic::save_profile_key(&next, id, *revision, slot, key.trim())?;
    }
    let mut config = registry.config.write().unwrap();
    if let Err(err) = transaction.commit() {
        drop(config);
        if let Some((id, _, slot, _)) = new_key {
            dynamic::clear_connections(&id, &[slot]);
        }
        return Err(crate::error_message(err));
    }
    next.revision = config.revision.wrapping_add(1);
    *config = next;
    drop(config);
    if let Some((id, slots)) = cleanup {
        dynamic::clear_connections(&id, &slots);
    }

    Ok(settings)
}

#[test]
fn launcher_limits_preserve_priority_rows_and_renamed_favorites() {
    let db = Database::open(std::path::Path::new(":memory:")).unwrap();
    let registry = Registry::new(&db).unwrap();
    let pinned = registry.favorites(vec![
        ("beam.core/settings".into(), "Beam Settings".into()),
        ("beam.core/about".into(), "About Beam".into()),
    ], vec![]);
    let names: Vec<_> = pinned.commands.iter().map(|r| (r.name.as_str(), r.group.as_str())).collect();
    assert_eq!(names, [("Settings", "Beam"), ("About", "Beam")]);
    let mut result = registry.search("beam settings", SearchScope::All, SearchResponse {
        query_id: 1,
        items: vec![],
    });
    assert_eq!(result.commands[0].match_tier, MatchTier::Exact);
    for i in 0..30 {
        result.commands.push(Core.row(&i.to_string(), "Fixture", "", "Run"));
    }
    let mut alias = Core.row("test", "Shortcut", "", "Run");
    alias.exact = true;
    result.commands.push(alias);
    result.limit_commands();
    assert_eq!(result.commands.len(), 22);
    assert!(result.commands.iter().any(|r| r.exact));
    assert!(result.commands.iter().any(|r| r.kind == RowKind::Web));
}

#[test]
fn saved_commands_respect_scope_changes_and_versions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("beam.sqlite");
    let db = Database::open(&path).unwrap();
    let mut link = Quicklink {
        options: CommandOptions::default(),
        icon: "link".into(),
        prompt: String::new(),
        id: 0,
        name: "Docs".into(),
        url: "https://example.com".into(),
        version: 0,
    };
    link.save(&db.0).unwrap();
    drop(db);
    let db = Database::open(&path).unwrap();
    let registry = Registry::new(&db).unwrap();
    let mut request = Invocation {
        id: "beam.quicklinks/1".into(),
        query: "docs".into(),
        scope: SearchScope::All,
        action: "run".into(),
        version: 1,
        argument: None,
    };
    assert!(matches!(registry.resolve(&request), Ok(Effect::Url(_))));
    request.scope = SearchScope::Files;
    assert!(registry.resolve(&request).is_err());
    request.scope = SearchScope::All;
    link.id = 1;
    link.version = 1;
    link.url = "https://example.org".into();
    link.save(&db.0).unwrap();
    assert!(Registry::new(&db).unwrap().resolve(&request).is_err());
    db.0.execute("INSERT INTO disabled_plugins VALUES ('quicklinks')", [])
        .unwrap();
    request.version = 2;
    assert!(Registry::new(&db).unwrap().resolve(&request).is_err());
}

#[test]
fn disabled_aliases_are_reusable_and_reactivation_is_atomic() {
    let mut db = Database::open(std::path::Path::new(":memory:")).unwrap();
    let registry = Registry::new(&db).unwrap();
    let mut change = |change| apply_change(&registry, &mut db, change);
    let toggle = |id: &str, enabled| PluginChange::Toggle { id: id.into(), enabled };
    let calculator = |alias: &str| PluginChange::Command {
        id: "beam.calculator/evaluate".into(),
        options: CommandOptions { alias: alias.into(), enabled: true },
    };
    change(toggle("calculator", false)).unwrap();
    let mut link = Quicklink::wikipedia();
    link.options.alias = "CALC".into();
    let mut saved = change(PluginChange::Save { link }).unwrap().links.remove(0);
    for action in [toggle("calculator", true), PluginChange::Reset { id: "calculator".into() }] {
        let issue = change(action).err().unwrap();
        assert!(issue.contains("Search Wikipedia") && issue.contains("Calculate expression"));
        assert!(!registry.config.read().unwrap().enabled(&calculator::Calculator));
    }
    change(calculator("sum")).unwrap();
    change(toggle("calculator", true)).unwrap();
    saved.options.enabled = false;
    let mut link = change(PluginChange::Save { link: saved }).unwrap().links.remove(0);
    assert_eq!(link.options.alias, "calc");
    change(calculator("calc")).unwrap();
    link.options.enabled = true;
    assert!(change(PluginChange::Save { link: link.clone() }).is_err());
    change(toggle("quicklinks", false)).unwrap();
    change(PluginChange::Save { link }).unwrap();
    assert!(change(toggle("quicklinks", true)).is_err());
    change(calculator("sum")).unwrap();
    change(toggle("quicklinks", true)).unwrap();
    let reopened = Registry::new(&db).unwrap();
    let cfg = reopened.config.read().unwrap();
    assert!(cfg.enabled(&Quicklinks) && cfg.enabled(&calculator::Calculator));
    assert_eq!(cfg.links[0].options.alias, "calc");
}

#[test]
fn plugin_settings_round_trip_and_alias_conflicts_roll_back() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("beam.sqlite");
    let mut db = Database::open(&path).unwrap();
    db.0.execute(
        "INSERT INTO quicklinks(name,url) VALUES('Legacy','https://example.com/?q={query}')",
        [],
    )
    .unwrap();
    let registry = Registry::new(&db).unwrap();
    let mut link = registry.config.read().unwrap().links[0].clone();
    assert!(link.options.enabled);
    link.options.alias = "CALC".into();
    let error = apply_change(
        &registry,
        &mut db,
        PluginChange::Save { link: link.clone() },
    )
    .err()
    .unwrap();
    assert!(error.contains("Legacy") && error.contains("Calculate expression"));
    link.options.alias = "gh".into();
    apply_change(&registry, &mut db, PluginChange::Save { link }).unwrap();
    for (key, value) in [
        ("precision", "Fixed"),
        ("digits", "2"),
        ("group", "true"),
        ("separator", "Comma"),
        ("formatted", "true"),
    ] {
        apply_change(
            &registry,
            &mut db,
            PluginChange::Set {
                profile_id: None,
                id: "calculator".into(),
                key: key.into(),
                value: value.into(),
            },
        )
        .unwrap();
    }
    drop(db);
    let mut db = Database::open(&path).unwrap();
    let registry = Registry::new(&db).unwrap();
    let request = Invocation {
        id: "beam.quicklinks/1".into(),
        query: "GH a & b".into(),
        scope: SearchScope::All,
        action: "run".into(),
        version: 2,
        argument: None,
    };
    assert!(
        matches!(registry.resolve(&request),Ok(Effect::Url(url)) if url=="https://example.com/?q=a%20%26%20b")
    );
    let calc = Invocation {
        id: "beam.calculator/evaluate".into(),
        query: "calc 10000/3".into(),
        version: 0,
        ..request
    };
    assert!(matches!(registry.resolve(&calc),Ok(Effect::Copy{text,..}) if text=="3.333,33"));
    let settings = apply_change(
        &registry,
        &mut db,
        PluginChange::Reset {
            id: "quicklinks".into(),
        },
    )
    .unwrap();
    assert_eq!(settings.links[0].name, "Legacy");
    assert!(settings.links[0].options.alias.is_empty());
}

#[test]
fn dynamic_plugin_resolves_open_view_and_hot_reloads() {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
    let paths = PluginPaths {
        bundled_dir: dir.path().join("bundled"),
        user_dir: dir.path().join("user"),
        data_dir: dir.path().join("data"),
    };
    let fixture_dir = paths.bundled_dir.join("fixture");
    std::fs::create_dir_all(fixture_dir.join("dist")).unwrap();
    std::fs::write(fixture_dir.join("dist/index.js"), "/* bundle */").unwrap();
    std::fs::write(
        fixture_dir.join("manifest.json"),
        r#"{
          "apiVersion": 1,
          "id": "fixture",
          "name": "Record",
          "version": "1.0.0",
          "description": "Task manager",
          "icon": "check-square",
          "entry": "dist/index.js",
          "permissions": ["storage"],
          "presentation": {
            "mode":"detachable", "window":{"layout":"tabs","width":800,"height":640,"minWidth":480,"minHeight":320},
            "newTabCommand":"panel", "openTabCommand":"panel"
          },
          "commands": [
            { "id": "panel", "name": "Rec Workspace", "panelId": "workspace" },
            { "id": "tool", "name": "Shape Picker", "alias": "shape", "acceptsArgument": false },
            { "id": "list", "name": "My Records", "subtitle": "View tasks", "keywords": ["fixture"] },
            { "id": "add", "name": "Rec Entry", "subtitle": "Create task", "alias": "rec", "keywords": ["fixture"] }
          ]
        }"#,
    )
    .unwrap();

    CommandOptions {
        alias: String::new(),
        enabled: false,
    }
    .save(&db.0, "beam.fixture/list")
    .unwrap();

    let registry = Registry::with_paths(&db, paths.clone()).unwrap();
    let named_rows = registry.search(
        "My Records",
        SearchScope::All,
        SearchResponse {
            query_id: 1,
            items: Vec::new(),
        },
    );
    assert!(named_rows
        .commands
        .iter()
        .any(|row| row.id == "beam.fixture/list" && !row.exact && row.source == PluginSource::Bundled));

    let res = registry.search(
        "rec Example entry",
        SearchScope::All,
        SearchResponse {
            query_id: 1,
            items: Vec::new(),
        },
    );
    let add_row = res
        .commands
        .iter()
        .find(|row| row.id == "beam.fixture/add")
        .expect("expected Rec Entry command row");
    assert!(add_row.exact);

    let effect = registry
        .resolve(&Invocation {
            id: add_row.id.clone(),
            action: "run".into(),
            version: add_row.version,
            query: "rec Example entry".into(),
            scope: SearchScope::All,
            argument: None,
        })
        .unwrap();
    assert!(matches!(
        effect,
        Effect::OpenView {
            plugin_id,
            command_id,
            argument: Some(arg),
            ..
        } if plugin_id == "fixture" && command_id == "add" && arg == "Example entry"
    ));

    // An open-only command still matches the alias and partial name.
    for query in ["shape", "shape pi", "shape picker", "shape #fff"] {
        let rows = registry.search(
            query,
            SearchScope::All,
            SearchResponse { query_id: 1, items: Vec::new() },
        );
        let row = rows.commands.iter().find(|r| r.id == "beam.fixture/tool").unwrap();
        let invocation = Invocation {
            id: row.id.clone(),
            action: "run".into(),
            version: row.version,
            query: query.into(),
            scope: SearchScope::All,
            argument: Some("explicit".into()),
        };
        assert!(matches!(
            registry.resolve(&invocation),
            Ok(Effect::OpenView { argument: None, .. })
        ), "{query}");
    }

    // A full panel name must beat a sibling alias and must never mount an inline view.
    let workspace = registry.search(
        "rec workspace",
        SearchScope::All,
        SearchResponse {
            query_id: 2,
            items: Vec::new(),
        },
    );
    let first = &workspace.commands[0];
    assert_eq!(first.id, "beam.fixture/panel");
    assert!(matches!(registry.resolve(&Invocation {
        id: first.id.clone(), version: first.version, action: "run".into(),
        query: "rec workspace".into(), scope: SearchScope::All, argument: None,
    }), Ok(Effect::OpenPanel { panel_id, .. }) if panel_id == "workspace"));

    // A pinned command name beginning with its alias must not become an inline argument.
    let favorites = registry.favorites(vec![(add_row.id.clone(), add_row.name.clone())], vec![]);
    let pinned = &favorites.commands[0];
    assert!(matches!(
        registry.resolve(&Invocation {
            id: pinned.id.clone(),
            action: "run".into(),
            version: pinned.version,
            query: pinned.name.clone(),
            scope: SearchScope::All,
            argument: None,
        }),
        Ok(Effect::OpenView { argument: None, .. })
    ));

    // The launcher can open the installed plugin’s settings directly.
    let configure = Invocation {
        id: "beam.core/configure/fixture".into(),
        action: "run".into(),
        version: 0,
        query: "fixture settings".into(),
        scope: SearchScope::All,
        argument: None,
    };
    assert!(
        matches!(registry.resolve(&configure), Ok(Effect::Settings(PreferencesSection::Plugin(id))) if id == "fixture")
    );

    // Hot-swap override in user_dir
    let override_dir = paths.user_dir.join("fixture");
    std::fs::create_dir_all(override_dir.join("dist")).unwrap();
    std::fs::write(override_dir.join("dist/index.js"), "/* override */").unwrap();
    std::fs::write(
        override_dir.join("manifest.json"),
        r#"{
          "apiVersion": 1,
          "id": "fixture",
          "name": "Record Pro",
          "version": "2.0.0",
          "entry": "dist/index.js",
          "commands": [
            { "id": "list", "name": "My Tasks", "keywords": ["fixture"] }
          ]
        }"#,
    )
    .unwrap();

    let settings = registry.reload_plugins(&db).unwrap();
    let fixture_info = settings
        .modules
        .iter()
        .find(|m| m.id == "fixture")
        .expect("fixture module in settings");
    assert_eq!(fixture_info.name, "Record Pro");
    assert_eq!(fixture_info.source, PluginSource::User);
    assert!(fixture_info.overriding_bundled);

    let favorites = registry.favorites(
        vec![
            ("beam.fixture/list".into(), "My Records".into()),
            ("beam.fixture/add".into(), "Rec Entry".into()),
        ],
        vec![],
    );
    assert_eq!(favorites.commands.len(), 1);
    assert_eq!(favorites.commands[0].name, "My Tasks");
    assert_eq!(favorites.commands[0].source, PluginSource::User);
}

#[test]
fn custom_icons_survive_duplicate_and_are_collected_after_last_use() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let dir = tempfile::tempdir().unwrap();
    let mut db = Database::open(&dir.path().join("icons.sqlite")).unwrap();
    let registry = Registry::new(&db).unwrap();
    let mut png = std::io::Cursor::new(Vec::new());
    image::RgbImage::new(16, 16)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let link = Quicklink {
        id: 0,
        version: 0,
        name: "Docs".into(),
        url: "https://example.com".into(),
        icon: format!("upload:{}", STANDARD.encode(png.get_ref())),
        prompt: String::new(),
        options: CommandOptions::default(),
    };
    apply_change(&registry, &mut db, PluginChange::Save { link }).unwrap();
    let first = registry.config.read().unwrap().links[0].clone();
    assert!(first.icon.starts_with("custom:"));
    let copy = Quicklink {
        id: 0,
        name: "Other".into(),
        ..first.clone()
    };
    apply_change(&registry, &mut db, PluginChange::Save { link: copy }).unwrap();
    apply_change(
        &registry,
        &mut db,
        PluginChange::Delete {
            id: first.id,
            version: first.version,
        },
    )
    .unwrap();
    let count = |db: &Database| {
        db.0.query_row("SELECT COUNT(*) FROM quicklink_icons", [], |r| {
            r.get::<_, i32>(0)
        })
        .unwrap()
    };
    assert_eq!(count(&db), 1);
    let mut remaining = Registry::new(&db).unwrap().config.read().unwrap().links[0].clone();
    assert_eq!(remaining.icon, first.icon);
    remaining.icon = "link".into();
    apply_change(&registry, &mut db, PluginChange::Save { link: remaining }).unwrap();
    assert_eq!(count(&db), 0);
}
