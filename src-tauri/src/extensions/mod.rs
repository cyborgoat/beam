mod settings;
use settings::*;
pub mod calculator;
mod quicklinks;
use crate::{
    core::search::{SearchResponse, SearchScope},
    db::Database,
    index::Index,
    preferences::PreferencesSection,
};
use quicklinks::{Quicklink, Quicklinks};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::RwLock;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize, Type)]
pub struct LauncherResponse {
    pub indexed: SearchResponse,
    commands: Vec<CommandRow>,
}

#[derive(Serialize, Type, PartialEq)]
#[serde(rename_all = "snake_case")]
enum RowKind {
    Command,
    Instant,
    Web,
}

#[derive(Serialize, Type)]
struct CommandRow {
    id: String,
    extension: String,
    group: String,
    icon: String,
    exact: bool,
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
    Copy { text: String, hide: bool },
    Prompt(String),
}
enum Effect {
    Settings,
    Url(String),
    Copy { text: String, hide: bool },
    Prompt(String),
}

trait Extension: Send + Sync {
    fn id(&self) -> &'static str;
    fn name(&self) -> &'static str;
    fn icon(&self) -> &'static str {
        "puzzle"
    }
    fn description(&self) -> &'static str {
        ""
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
            extension: self.id().into(),
            group: self.name().into(),
            icon: self.icon().into(),
            exact: false,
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
    let terms = terms.to_lowercase();
    query.to_lowercase().split_whitespace().all(|word| {
        let mut chars = terms.chars();
        terms.contains(word)
            || (word.chars().count() >= 3 && word.chars().all(|c| chars.any(|other| other == c)))
    })
}
fn matches_settings(query: &str) -> bool {
    const KEYWORDS: &str = "beam settings preferences options configuration open hotkeys appearance search scope";
    query.to_lowercase().split_whitespace().all(|word| {
        KEYWORDS.split_whitespace().any(|keyword| matches_terms(word, keyword))
    })
}

#[test]
fn settings_search_does_not_match_across_keywords() {
    assert!(!matches_settings("ray"));
    assert!(matches_settings("beam set"));
    assert!(matches_settings("cfg"));
}

struct Core;
impl Extension for Core {
    fn id(&self) -> &'static str {
        "core"
    }
    fn name(&self) -> &'static str {
        "Beam"
    }
    fn optional(&self) -> bool {
        false
    }
    fn search(&self, query: &str, scope: SearchScope, _: &Config, rows: &mut Vec<CommandRow>) {
        if matches!(scope,SearchScope::All|SearchScope::Apps) && matches_settings(query){
            rows.push(self.row("settings","Beam Settings","Open Beam settings, hotkeys, appearance, and search scope","Open"));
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
            "beam.core/settings" => Ok(Effect::Settings),
            "beam.core/web" => crate::browser_target(&request.query).map(Effect::Url),
            _ => Err("Unknown command".into()),
        }
    }
}

#[derive(Default)]
struct Config {
    options: Options,
    revision: u32,
    disabled: Vec<String>,
    links: Vec<Quicklink>,
}
impl Config {
    fn load(db: &rusqlite::Connection, modules: &[Box<dyn Extension>]) -> rusqlite::Result<Self> {
        let options = Options::load(db, modules)?;
        let mut disabled = db.prepare("SELECT id FROM disabled_extensions")?;
        let mut links = db.prepare(
            "SELECT q.id,name,url,version,COALESCE(d.icon,'link'),COALESCE(d.prompt,'') FROM quicklinks q LEFT JOIN quicklink_details d USING(id) ORDER BY name COLLATE NOCASE,id",
        )?;
        let disabled = disabled
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let links = links
            .query_map([], |row| {
                Ok(Quicklink {
                    id: row.get(0)?,
                    options: options
                        .commands
                        .get(&format!("beam.quicklinks/{}", row.get::<_, u32>(0)?))
                        .cloned()
                        .unwrap_or_default(),
                    icon: row.get(4)?,
                    prompt: row.get(5)?,
                    name: row.get(1)?,
                    url: row.get(2)?,
                    version: row.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Self {
            disabled,
            links,
            options,
            revision: 0,
        })
    }
    fn enabled(&self, module: &dyn Extension) -> bool {
        !module.optional() || !self.disabled.iter().any(|id| id == module.id())
    }
}

pub struct Registry {
    modules: Vec<Box<dyn Extension>>,
    config: RwLock<Config>,
}
impl Registry {
    pub fn new(db: &Database) -> rusqlite::Result<Self> {
        let modules: Vec<Box<dyn Extension>> = vec![
            Box::new(calculator::Calculator),
            Box::new(Core),
            Box::new(Quicklinks),
        ];
        Ok(Self {
            config: RwLock::new(Config::load(&db.0, &modules)?),
            modules,
        })
    }
    pub fn search(
        &self,
        query: &str,
        scope: SearchScope,
        indexed: SearchResponse,
    ) -> LauncherResponse {
        let config = self.config.read().unwrap();
        let mut commands = Vec::new();
        if !query.is_empty() {
            for module in &self.modules {
                if config.enabled(module.as_ref()) {
                    module.search(query, scope, &config, &mut commands)
                }
            }
        }
        commands.sort_by_key(|row| !row.exact);
        LauncherResponse { indexed, commands }
    }
    fn resolve(&self, request: &Invocation) -> Result<Effect, String> {
        let config = self.config.read().unwrap();
        let stale = "Command changed or unavailable. Reopen it to try again.";
        if request.query.trim().is_empty() || request.query.chars().count() > 256 {
            return Err("Invalid query".into());
        }
        let module = self
            .modules
            .iter()
            .find(|m| {
                request.id.starts_with(&format!("beam.{}/", m.id())) && config.enabled(m.as_ref())
            })
            .ok_or(stale)?;
        let mut rows = Vec::new();
        module.search(&request.query, request.scope, &config, &mut rows);
        if !rows.iter().any(|row| {
            row.id == request.id
                && row.version == request.version
                && row.actions.iter().any(|action| action.id == request.action)
        }) {
            return Err(stale.into());
        }
        module.run(&config, request)
    }
    fn settings(&self, config: &Config) -> ExtensionSettings {
        ExtensionSettings {
            modules: self
                .modules
                .iter()
                .filter(|m| m.optional())
                .map(|m| ModuleInfo {
                    id: m.id().into(),
                    name: m.name().into(),
                    enabled: config.enabled(m.as_ref()),
                    icon: m.icon().into(),
                    description: m.description().into(),
                    fields: m
                        .fields()
                        .into_iter()
                        .map(|mut field| {
                            field.value = config.options.get(m.id(), &field.key).to_owned();
                            field
                        })
                        .collect(),
                    commands: m
                        .commands()
                        .into_iter()
                        .map(|mut command| {
                            command.options = config.options.commands[&command.id].clone();
                            command
                        })
                        .collect(),
                })
                .collect(),
            links: config.links.clone(),
        }
    }
}

#[tauri::command]
#[specta::specta]
pub async fn run_command(app: AppHandle, request: Invocation) -> Result<Outcome, String> {
    match app.state::<Registry>().resolve(&request)? {
        Effect::Settings => {
            crate::preferences::open_preferences(app.clone(), PreferencesSection::Hotkeys)?
        }
        Effect::Url(url) => crate::open_browser(app.clone(), url).await?,
        Effect::Copy { text, hide } => return Ok(Outcome::Copy { text, hide }),
        Effect::Prompt(label) => return Ok(Outcome::Prompt(label)),
    }
    Ok(Outcome::Done)
}

#[derive(Serialize, Type)]
struct ModuleInfo {
    icon: String,
    description: String,
    fields: Vec<Field>,
    commands: Vec<CommandSetting>,
    id: String,
    name: String,
    enabled: bool,
}
#[derive(Serialize, Type)]
pub struct ExtensionSettings {
    modules: Vec<ModuleInfo>,
    links: Vec<Quicklink>,
}
#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ExtensionChange {
    Set {
        id: String,
        key: String,
        value: String,
    },
    Command {
        id: String,
        options: CommandOptions,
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
pub fn extension_settings(registry: tauri::State<Registry>) -> ExtensionSettings {
    registry.settings(&registry.config.read().unwrap())
}

#[tauri::command]
#[specta::specta]
pub async fn update_extensions(
    app: AppHandle,
    change: ExtensionChange,
) -> Result<ExtensionSettings, String> {
    let index = app.state::<Index>();
    let registry = app.state::<Registry>();
    let settings = apply_change(&registry, &mut index.db.lock().unwrap(), change)?;
    let _ = app.emit("beam://extensions-changed", ());
    Ok(settings)
}

fn apply_change(
    registry: &Registry,
    db: &mut Database,
    change: ExtensionChange,
) -> Result<ExtensionSettings, String> {
    let transaction = db.0.transaction().map_err(crate::error_message)?;
    match change {
        ExtensionChange::Set { id, key, value } => {
            let module = registry
                .modules
                .iter()
                .find(|m| m.id() == id && m.optional())
                .ok_or("Unknown extension")?;
            settings::set_field(&transaction, module.as_ref(), &key, value.trim())?;
        }
        ExtensionChange::Command { id, options } => {
            if !registry
                .modules
                .iter()
                .flat_map(|m| m.commands())
                .any(|cmd| cmd.id == id)
            {
                return Err("Unknown command".into());
            }
            options.save(&transaction, &id)?;
        }
        ExtensionChange::Reset { id } => {
            if !registry
                .modules
                .iter()
                .any(|m| m.optional() && m.id() == id)
            {
                return Err("Unknown extension".into());
            }
            transaction
                .execute("DELETE FROM extension_preferences WHERE module=?1", [&id])
                .map_err(crate::error_message)?;
            transaction
                .execute(
                    "DELETE FROM command_preferences WHERE instr(id,?1)=1",
                    [format!("beam.{id}/")],
                )
                .map_err(crate::error_message)?;
            transaction
                .execute("DELETE FROM disabled_extensions WHERE id=?1", [id])
                .map_err(crate::error_message)?;
        }
        ExtensionChange::Toggle { id, enabled } => {
            if !registry
                .modules
                .iter()
                .any(|m| m.optional() && m.id() == id)
            {
                return Err("Unknown extension".into());
            }
            let sql = if enabled {
                "DELETE FROM disabled_extensions WHERE id=?1"
            } else {
                "INSERT OR IGNORE INTO disabled_extensions VALUES (?1)"
            };
            transaction
                .execute(sql, [id])
                .map_err(crate::error_message)?;
        }
        ExtensionChange::Save { link } => link.save(&transaction)?,
        ExtensionChange::Delete { id, version } => {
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
    let mut next = Config::load(&transaction, &registry.modules).map_err(crate::error_message)?;
    let settings = registry.settings(&next);
    settings.validate_aliases()?;
    let mut config = registry.config.write().unwrap();
    transaction.commit().map_err(crate::error_message)?;
    next.revision = config.revision.wrapping_add(1);
    *config = next;

    Ok(settings)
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
    db.0.execute("INSERT INTO disabled_extensions VALUES ('quicklinks')", [])
        .unwrap();
    request.version = 2;
    assert!(Registry::new(&db).unwrap().resolve(&request).is_err());
}

#[test]
fn extension_settings_round_trip_and_alias_conflicts_roll_back() {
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
        ExtensionChange::Save { link: link.clone() },
    )
    .err()
    .unwrap();
    assert!(error.contains("Legacy") && error.contains("Calculate expression"));
    link.options.alias = "gh".into();
    apply_change(&registry, &mut db, ExtensionChange::Save { link }).unwrap();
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
            ExtensionChange::Set {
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
        ExtensionChange::Reset {
            id: "quicklinks".into(),
        },
    )
    .unwrap();
    assert_eq!(settings.links[0].name, "Legacy");
    assert!(settings.links[0].options.alias.is_empty());
}
