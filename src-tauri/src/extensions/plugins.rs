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
    matches_terms, CommandOptions, CommandRow, CommandSetting, Config, Control, Effect, Extension,
    ExtensionSettings, Field, Invocation, Registry,
};
use crate::{
    core::search::SearchScope,
    db::PluginFileRecord,
    index::Index,
};

const MAX_KV_VALUE_BYTES: usize = 2 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
const MAX_BUNDLE_BYTES: u64 = 4 * 1024 * 1024;
const PLUGIN_WATCH_DEBOUNCE: Duration = Duration::from_millis(250);
const PLUGIN_POLL_INTERVAL: Duration = Duration::from_secs(2);
const RESERVED_IDS: &[&str] = &["core", "calculator", "quicklinks"];

static FILE_ID_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ExtensionSource {
    Builtin,
    Bundled,
    User,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
pub enum PluginPermission {
    #[serde(rename = "storage")]
    Storage,
    #[serde(rename = "files:pick")]
    FilesPick,
    #[serde(rename = "files:open")]
    FilesOpen,
    #[serde(rename = "clipboard")]
    Clipboard,
    #[serde(rename = "open_url")]
    OpenUrl,
}

impl PluginPermission {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Storage => "storage",
            Self::FilesPick => "files:pick",
            Self::FilesOpen => "files:open",
            Self::Clipboard => "clipboard",
            Self::OpenUrl => "open_url",
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginFieldSpec {
    pub group: String,
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub field_type: String,
    #[serde(default)]
    pub default: String,
    #[serde(default)]
    pub options: Vec<String>,
    pub min: Option<u8>,
    pub max: Option<u8>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginCommandSpec {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub alias: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub api_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_icon")]
    pub icon: String,
    pub entry: String,
    #[serde(default)]
    pub permissions: Vec<PluginPermission>,
    #[serde(default)]
    pub preferences: Vec<PluginFieldSpec>,
    pub commands: Vec<PluginCommandSpec>,
}

fn default_icon() -> String {
    "puzzle".into()
}

#[derive(Clone, Debug, Serialize, Type)]
pub struct PluginLoadError {
    pub folder: String,
    pub message: String,
}

#[derive(Clone, Debug)]
pub struct PluginPaths {
    pub bundled_dir: PathBuf,
    pub user_dir: PathBuf,
    pub data_dir: PathBuf,
}

impl PluginPaths {
    pub fn from_app(app: &AppHandle) -> Result<Self, String> {
        let app_data = app.path().app_data_dir().map_err(crate::error_message)?;
        let user_dir = app_data.join("extensions");
        let data_dir = app_data.join("extension-data");
        fs::create_dir_all(&user_dir).map_err(crate::error_message)?;
        fs::create_dir_all(&data_dir).map_err(crate::error_message)?;

        let bundled_dir = resolve_bundled_dir(app);
        Ok(Self {
            bundled_dir,
            user_dir,
            data_dir,
        })
    }

    pub fn plugin_files_dir(&self, plugin_id: &str) -> PathBuf {
        self.data_dir.join(plugin_id).join("files")
    }
}

fn resolve_bundled_dir(app: &AppHandle) -> PathBuf {
    if let Ok(resource_dir) = app.path().resource_dir() {
        for candidate in [
            resource_dir.join("resources").join("extensions"),
            resource_dir.join("extensions"),
        ] {
            if candidate.is_dir() {
                return candidate;
            }
        }
    }
    #[cfg(debug_assertions)]
    {
        let dev_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("extensions");
        if dev_dir.is_dir() {
            return dev_dir;
        }
    }
    app.path()
        .resource_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("resources")
        .join("extensions")
}

#[derive(Clone, Debug)]
pub struct DynamicPlugin {
    pub manifest: PluginManifest,
    pub entry_path: PathBuf,
    pub source: ExtensionSource,
    pub overriding_bundled: bool,
    pub fingerprint: u32,
}

impl DynamicPlugin {
    pub fn has_permission(&self, permission: PluginPermission) -> bool {
        self.manifest.permissions.contains(&permission)
    }

    pub fn read_bundle_code(&self) -> Result<String, String> {
        let meta = fs::metadata(&self.entry_path)
            .map_err(|err| format!("Plugin entry is unreadable: {err}"))?;
        if meta.len() > MAX_BUNDLE_BYTES {
            return Err("Plugin bundle exceeds the 4 MB size limit.".into());
        }
        fs::read_to_string(&self.entry_path)
            .map_err(|err| format!("Could not read plugin bundle: {err}"))
    }

    fn command_full_id(&self, command_id: &str) -> String {
        format!("beam.{}/{}", self.manifest.id, command_id)
    }
}

impl Extension for DynamicPlugin {
    fn id(&self) -> &str {
        &self.manifest.id
    }

    fn name(&self) -> &str {
        &self.manifest.name
    }

    fn icon(&self) -> &str {
        &self.manifest.icon
    }

    fn description(&self) -> &str {
        &self.manifest.description
    }

    fn fields(&self) -> Vec<Field> {
        self.manifest
            .preferences
            .iter()
            .filter_map(spec_to_field)
            .collect()
    }

    fn commands(&self) -> Vec<CommandSetting> {
        self.manifest
            .commands
            .iter()
            .map(|cmd| CommandSetting {
                id: self.command_full_id(&cmd.id),
                name: cmd.name.clone(),
                options: CommandOptions {
                    alias: cmd.alias.clone(),
                    enabled: true,
                },
            })
            .collect()
    }

    fn search(&self, query: &str, scope: SearchScope, config: &Config, rows: &mut Vec<CommandRow>) {
        if scope != SearchScope::All {
            return;
        }
        let mut found = Vec::new();
        for cmd in &self.manifest.commands {
            let full_id = self.command_full_id(&cmd.id);
            let options = config
                .options
                .commands
                .get(&full_id)
                .cloned()
                .unwrap_or_default();
            if !options.enabled {
                continue;
            }
            let alias = options.argument(query);
            let matches_text = if alias.is_some() {
                true
            } else {
                let mut haystack = format!("{} {} {}", self.manifest.name, cmd.name, cmd.subtitle);
                for kw in &cmd.keywords {
                    haystack.push(' ');
                    haystack.push_str(kw);
                }
                matches_terms(query, &haystack)
            };
            if !matches_text {
                continue;
            }
            let label = if cmd.label.trim().is_empty() {
                "Open Command"
            } else {
                cmd.label.trim()
            };
            let mut row = self.row(&cmd.id, &cmd.name, &cmd.subtitle, label);
            row.exact = alias.is_some();
            row.version = self.fingerprint;
            if row.exact {
                found.insert(0, row);
            } else {
                found.push(row);
            }
        }
        rows.extend(found);
    }

    fn run(&self, config: &Config, request: &Invocation) -> Result<Effect, String> {
        let Some(cmd_key) = request
            .id
            .strip_prefix(&format!("beam.{}/", self.manifest.id))
        else {
            return Err("Unknown plugin command".into());
        };
        let cmd = self
            .manifest
            .commands
            .iter()
            .find(|c| c.id == cmd_key)
            .ok_or("Plugin command unavailable")?;
        let full_id = self.command_full_id(&cmd.id);
        let inline = config
            .options
            .commands
            .get(&full_id)
            .and_then(|opts| opts.argument(&request.query))
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let argument = inline.or_else(|| request.argument.clone());
        Ok(Effect::OpenView {
            plugin_id: self.manifest.id.clone(),
            command_id: cmd.id.clone(),
            title: cmd.name.clone(),
            icon: self.manifest.icon.clone(),
            argument,
        })
    }
}

fn spec_to_field(spec: &PluginFieldSpec) -> Option<Field> {
    match spec.field_type.as_str() {
        "toggle" => {
            let default = spec.default == "true";
            Some(Field::toggle(&spec.group, &spec.key, &spec.label, default))
        }
        "select" => {
            if spec.options.is_empty() {
                return None;
            }
            let default = if spec.options.iter().any(|opt| opt == &spec.default) {
                spec.default.as_str()
            } else {
                spec.options[0].as_str()
            };
            Some(Field::new(
                &spec.group,
                &spec.key,
                &spec.label,
                Control::Select {
                    options: spec.options.clone(),
                },
                default,
            ))
        }
        "number" => {
            let min = spec.min.unwrap_or(0);
            let max = spec.max.unwrap_or(100).max(min);
            let default = spec
                .default
                .parse::<u8>()
                .ok()
                .filter(|n| (*n >= min) && (*n <= max))
                .unwrap_or(min);
            Some(Field::new(
                &spec.group,
                &spec.key,
                &spec.label,
                Control::Number { min, max },
                &default.to_string(),
            ))
        }
        "text" => {
            let default = if spec.default.trim().is_empty() {
                "Default"
            } else {
                spec.default.trim()
            };
            Some(Field::new(
                &spec.group,
                &spec.key,
                &spec.label,
                Control::Text,
                default,
            ))
        }
        _ => None,
    }
}

pub fn valid_slug(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 40
        && value.starts_with(|c: char| c.is_ascii_lowercase())
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

pub fn load_plugin_dir(
    dir: &Path,
    source: ExtensionSource,
) -> Result<DynamicPlugin, String> {
    let root_dir = fs::canonicalize(dir)
        .map_err(|err| format!("Could not access extension directory: {err}"))?;
    let manifest_path = root_dir.join("manifest.json");
    let raw_manifest = fs::read_to_string(&manifest_path)
        .map_err(|err| format!("Missing or unreadable manifest.json: {err}"))?;
    let mut manifest: PluginManifest = serde_json::from_str(&raw_manifest)
        .map_err(|err| format!("Invalid manifest.json: {err}"))?;

    if manifest.api_version != 1 {
        return Err(format!(
            "Unsupported plugin apiVersion {} (expected 1).",
            manifest.api_version
        ));
    }
    manifest.id = manifest.id.trim().to_owned();
    manifest.name = manifest.name.trim().to_owned();
    manifest.version = manifest.version.trim().to_owned();
    if !valid_slug(&manifest.id) {
        return Err(
            "Plugin id must start with a lowercase letter and use only lowercase letters, digits, hyphens, or underscores."
                .into(),
        );
    }
    if RESERVED_IDS.contains(&manifest.id.as_str()) {
        return Err(format!("Plugin id “{}” is reserved by Beam.", manifest.id));
    }
    if manifest.name.is_empty() || manifest.name.chars().count() > 64 {
        return Err("Plugin name must be 1–64 characters.".into());
    }
    if manifest.version.is_empty() || manifest.version.chars().count() > 32 {
        return Err("Plugin version must be 1–32 characters.".into());
    }
    if manifest.commands.is_empty() || manifest.commands.len() > 32 {
        return Err("Plugin must declare between 1 and 32 commands.".into());
    }

    let mut seen_cmds = HashSet::new();
    for cmd in &manifest.commands {
        if !valid_slug(&cmd.id) {
            return Err(format!("Invalid command id “{}”.", cmd.id));
        }
        if !seen_cmds.insert(cmd.id.clone()) {
            return Err(format!("Duplicate command id “{}”.", cmd.id));
        }
        if cmd.name.trim().is_empty() || cmd.name.chars().count() > 80 {
            return Err(format!("Command “{}” requires a name (1–80 chars).", cmd.id));
        }
    }

    let mut seen_fields = HashSet::new();
    for pref in &manifest.preferences {
        if !valid_slug(&pref.key) || !seen_fields.insert(pref.key.clone()) {
            return Err(format!("Invalid or duplicate preference key “{}”.", pref.key));
        }
        if spec_to_field(pref).is_none() {
            return Err(format!(
                "Preference “{}” has an unsupported type or missing options.",
                pref.key
            ));
        }
    }

    let entry_rel = Path::new(manifest.entry.trim());
    if entry_rel.as_os_str().is_empty() || entry_rel.is_absolute() {
        return Err("Plugin entry must be a relative path inside the plugin directory.".into());
    }
    if entry_rel
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::RootDir | std::path::Component::Prefix(_)))
    {
        return Err("Plugin entry cannot traverse outside the plugin directory.".into());
    }
    let entry_path = fs::canonicalize(root_dir.join(entry_rel))
        .map_err(|err| format!("Plugin entry “{}” not found: {err}", manifest.entry))?;
    if !entry_path.starts_with(&root_dir) || !entry_path.is_file() {
        return Err("Plugin entry must be a file inside the plugin directory.".into());
    }
    let entry_meta = fs::metadata(&entry_path).map_err(|err| err.to_string())?;
    if entry_meta.len() > MAX_BUNDLE_BYTES {
        return Err("Plugin entry exceeds the 4 MB bundle limit.".into());
    }

    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    raw_manifest.hash(&mut hasher);
    entry_meta.len().hash(&mut hasher);
    if let Ok(modified) = entry_meta.modified() {
        if let Ok(dur) = modified.duration_since(UNIX_EPOCH) {
            dur.as_nanos().hash(&mut hasher);
        }
    }
    let fingerprint = (hasher.finish() as u32).max(1);

    Ok(DynamicPlugin {
        manifest,
        entry_path,
        source,
        overriding_bundled: false,
        fingerprint,
    })
}

pub fn discover_plugins(paths: &PluginPaths) -> (Vec<DynamicPlugin>, Vec<PluginLoadError>) {
    let mut by_id: HashMap<String, DynamicPlugin> = HashMap::new();
    let mut bundled_ids: HashSet<String> = HashSet::new();
    let mut errors = Vec::new();

    for (dir, source) in [
        (&paths.bundled_dir, ExtensionSource::Bundled),
        (&paths.user_dir, ExtensionSource::User),
    ] {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        let mut subdirs: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .collect();
        subdirs.sort();

        for subdir in subdirs {
            let folder_name = subdir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_owned();
            if folder_name.starts_with('.') {
                continue;
            }
            match load_plugin_dir(&subdir, source) {
                Ok(mut plugin) => {
                    if source == ExtensionSource::Bundled {
                        bundled_ids.insert(plugin.manifest.id.clone());
                    } else if bundled_ids.contains(&plugin.manifest.id) {
                        plugin.overriding_bundled = true;
                    }
                    by_id.insert(plugin.manifest.id.clone(), plugin);
                }
                Err(message) => {
                    errors.push(PluginLoadError {
                        folder: folder_name,
                        message,
                    });
                }
            }
        }
    }

    let mut plugins: Vec<DynamicPlugin> = by_id.into_values().collect();
    plugins.sort_by(|a, b| {
        a.manifest
            .name
            .to_lowercase()
            .cmp(&b.manifest.name.to_lowercase())
            .then_with(|| a.manifest.id.cmp(&b.manifest.id))
    });
    (plugins, errors)
}

pub struct PluginWatch {
    _watcher: Mutex<Box<dyn Watcher + Send>>,
}

impl PluginWatch {
    pub fn start(app: &AppHandle, watch_dir: PathBuf) -> Result<(), String> {
        fs::create_dir_all(&watch_dir).map_err(crate::error_message)?;
        let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
        let mut watcher: Box<dyn Watcher + Send> = match notify::recommended_watcher(tx.clone()) {
            Ok(w) => Box::new(w),
            Err(_) => Box::new(
                PollWatcher::new(
                    tx,
                    NotifyConfig::default().with_poll_interval(PLUGIN_POLL_INTERVAL),
                )
                .map_err(crate::error_message)?,
            ),
        };
        watcher
            .watch(&watch_dir, RecursiveMode::Recursive)
            .map_err(crate::error_message)?;

        let handle = app.clone();
        thread::Builder::new()
            .name("beam-plugin-watch".into())
            .spawn(move || {
                while rx.recv().is_ok() {
                    let deadline = Instant::now() + PLUGIN_WATCH_DEBOUNCE;
                    loop {
                        let remaining = deadline.saturating_duration_since(Instant::now());
                        if remaining.is_zero() {
                            break;
                        }
                        if rx.recv_timeout(remaining).is_err() {
                            break;
                        }
                    }
                    let index = handle.state::<Index>();
                    let registry = handle.state::<Registry>();
                    if let Ok(db) = index.db.lock() {
                        if registry.reload_plugins(&db).is_ok() {
                            let _ = handle.emit("beam://extensions-changed", ());
                        }
                    };
                }
            })
            .map_err(crate::error_message)?;

        app.manage(Self {
            _watcher: Mutex::new(watcher),
        });
        Ok(())
    }
}

#[derive(Serialize, Type)]
pub struct PluginBundle {
    pub plugin_id: String,
    pub name: String,
    pub icon: String,
    pub version: String,
    pub revision: u32,
    pub permissions: Vec<PluginPermission>,
    pub preferences: HashMap<String, String>,
    pub code: String,
}

#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StoredFile {
    pub id: String,
    pub name: String,
    pub size_bytes: u32,
    pub created_at: f64,
}

fn require_plugin_permission(
    registry: &Registry,
    plugin_id: &str,
    permission: PluginPermission,
) -> Result<(), String> {
    let config = registry.config.read().unwrap();
    let plugin = config
        .plugins
        .iter()
        .find(|p| p.manifest.id == plugin_id)
        .ok_or("Plugin not found.")?;
    if !config.enabled(plugin) {
        return Err("Plugin is disabled.".into());
    }
    if !plugin.has_permission(permission) {
        return Err(format!(
            "Plugin “{}” does not declare the “{}” permission.",
            plugin.manifest.name,
            permission.as_str()
        ));
    }
    Ok(())
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    if cleaned.is_empty() || cleaned.chars().all(|c| c == '.') {
        "attachment".into()
    } else {
        cleaned
    }
}

fn next_file_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let seq = FILE_ID_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{nanos:x}-{seq:x}")
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(crate::error_message)?;
    for entry in fs::read_dir(src).map_err(crate::error_message)? {
        let entry = entry.map_err(crate::error_message)?;
        let file_type = entry.file_type().map_err(crate::error_message)?;
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') || name == "node_modules" {
            continue;
        }
        let target = dst.join(name);
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), target).map_err(crate::error_message)?;
        }
    }
    Ok(())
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
    if !plugin.manifest.commands.iter().any(|c| c.id == command_id) {
        return Err("Plugin command unavailable.".into());
    }
    if let Some(opts) = config.options.commands.get(&full_cmd_id) {
        if !opts.enabled {
            return Err("Plugin command is disabled.".into());
        }
    }
    let code = plugin.read_bundle_code()?;
    let preferences = config
        .options
        .values_for(&plugin_id)
        .cloned()
        .unwrap_or_default();
    Ok(PluginBundle {
        plugin_id: plugin.manifest.id.clone(),
        name: plugin.manifest.name.clone(),
        icon: plugin.manifest.icon.clone(),
        version: plugin.manifest.version.clone(),
        revision: plugin.fingerprint.wrapping_add(config.revision),
        permissions: plugin.manifest.permissions.clone(),
        preferences,
        code,
    })
}

#[tauri::command]
#[specta::specta]
pub fn plugin_storage_get(
    app: AppHandle,
    plugin_id: String,
    key: String,
) -> Result<Option<String>, String> {
    require_plugin_permission(&app.state::<Registry>(), &plugin_id, PluginPermission::Storage)?;
    if key.is_empty() || key.len() > 128 {
        return Err("Invalid storage key.".into());
    }
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    db.plugin_kv_get(&plugin_id, &key).map_err(crate::error_message)
}

#[tauri::command]
#[specta::specta]
pub fn plugin_storage_set(
    app: AppHandle,
    plugin_id: String,
    key: String,
    value: String,
) -> Result<(), String> {
    require_plugin_permission(&app.state::<Registry>(), &plugin_id, PluginPermission::Storage)?;
    if key.is_empty() || key.len() > 128 {
        return Err("Invalid storage key.".into());
    }
    if value.len() > MAX_KV_VALUE_BYTES {
        return Err("Storage value exceeds the 2 MB limit.".into());
    }
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    db.plugin_kv_set(&plugin_id, &key, &value)
        .map_err(crate::error_message)
}

#[tauri::command]
#[specta::specta]
pub fn plugin_storage_remove(
    app: AppHandle,
    plugin_id: String,
    key: String,
) -> Result<(), String> {
    require_plugin_permission(&app.state::<Registry>(), &plugin_id, PluginPermission::Storage)?;
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    db.plugin_kv_remove(&plugin_id, &key)
        .map_err(crate::error_message)
}

#[tauri::command]
#[specta::specta]
pub fn plugin_storage_list(app: AppHandle, plugin_id: String) -> Result<Vec<String>, String> {
    require_plugin_permission(&app.state::<Registry>(), &plugin_id, PluginPermission::Storage)?;
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    db.plugin_kv_list(&plugin_id).map_err(crate::error_message)
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_pick_files(
    window: WebviewWindow,
    plugin_id: String,
    multiple: bool,
) -> Result<Vec<StoredFile>, String> {
    let app = window.app_handle().clone();
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        PluginPermission::FilesPick,
    )?;

    let Some(_guard) = crate::acquire_dialog_guard(&app) else {
        return Ok(Vec::new());
    };

    let dialog_window = window.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<PathBuf>, String> {
        let builder = dialog_window
            .dialog()
            .file()
            .set_title("Select files to attach")
            .set_parent(&dialog_window);
        if multiple {
            let Some(paths) = builder.blocking_pick_files() else {
                return Ok(Vec::new());
            };
            paths
                .into_iter()
                .map(|p| p.into_path().map_err(crate::error_message))
                .collect()
        } else {
            let Some(path) = builder.blocking_pick_file() else {
                return Ok(Vec::new());
            };
            Ok(vec![path.into_path().map_err(crate::error_message)?])
        }
    })
    .await
    .map_err(crate::error_message)??;

    crate::refocus_launcher(&app);

    if picked.is_empty() {
        return Ok(Vec::new());
    }

    let files_dir = app.state::<Registry>().paths().plugin_files_dir(&plugin_id);
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<StoredFile>, String> {
        fs::create_dir_all(&files_dir).map_err(crate::error_message)?;
        let mut stored = Vec::with_capacity(picked.len());
        let index = app.state::<Index>();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;

        for source_path in picked {
            let meta = fs::metadata(&source_path).map_err(crate::error_message)?;
            if !meta.is_file() {
                continue;
            }
            if meta.len() > MAX_FILE_BYTES {
                return Err(format!(
                    "“{}” exceeds the 50 MB attachment limit.",
                    source_path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("file")
                ));
            }
            let original_name = source_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("attachment")
                .to_owned();
            let id = next_file_id();
            let rel_path = format!("{id}-{}", sanitize_filename(&original_name));
            let destination = files_dir.join(&rel_path);
            fs::copy(&source_path, &destination).map_err(crate::error_message)?;

            let record = PluginFileRecord {
                id: id.clone(),
                plugin_id: plugin_id.clone(),
                name: original_name.clone(),
                rel_path,
                size_bytes: meta.len() as i64,
                created_at: now,
            };
            {
                let db = index.db.lock().unwrap();
                if let Err(err) = db.plugin_file_insert(&record) {
                    let _ = fs::remove_file(&destination);
                    return Err(crate::error_message(err));
                }
            }
            stored.push(StoredFile {
                id,
                name: original_name,
                size_bytes: meta.len().min(u64::from(u32::MAX)) as u32,
                created_at: now as f64,
            });
        }
        Ok(stored)
    })
    .await
    .map_err(crate::error_message)?
}

fn resolve_owned_file(app: &AppHandle, plugin_id: &str, file_id: &str) -> Result<PathBuf, String> {
    let record = {
        let index = app.state::<Index>();
        let db = index.db.lock().unwrap();
        db.plugin_file_get(plugin_id, file_id)
            .map_err(crate::error_message)?
            .ok_or("Attachment not found.")?
    };
    let files_dir = app.state::<Registry>().paths().plugin_files_dir(plugin_id);
    let path = files_dir.join(&record.rel_path);
    if !path.is_file() {
        return Err("Attachment file is missing from storage.".into());
    }
    Ok(path)
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_open_file(
    app: AppHandle,
    plugin_id: String,
    file_id: String,
) -> Result<(), String> {
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        PluginPermission::FilesOpen,
    )?;
    let path = resolve_owned_file(&app, &plugin_id, &file_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_path(path.to_string_lossy().as_ref(), None::<&str>)
            .map_err(crate::error_message)
    })
    .await
    .map_err(crate::error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_reveal_file(
    app: AppHandle,
    plugin_id: String,
    file_id: String,
) -> Result<(), String> {
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        PluginPermission::FilesOpen,
    )?;
    let path = resolve_owned_file(&app, &plugin_id, &file_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .reveal_item_in_dir(&path)
            .map_err(crate::error_message)
    })
    .await
    .map_err(crate::error_message)?
}

#[tauri::command]
#[specta::specta]
pub fn plugin_delete_file(
    app: AppHandle,
    plugin_id: String,
    file_id: String,
) -> Result<(), String> {
    let registry = app.state::<Registry>();
    if require_plugin_permission(&registry, &plugin_id, PluginPermission::FilesPick).is_err() {
        require_plugin_permission(&registry, &plugin_id, PluginPermission::Storage)?;
    }
    let deleted = {
        let index = app.state::<Index>();
        let db = index.db.lock().unwrap();
        db.plugin_file_delete(&plugin_id, &file_id)
            .map_err(crate::error_message)?
    };
    if let Some(record) = deleted {
        let path = registry
            .paths()
            .plugin_files_dir(&plugin_id)
            .join(&record.rel_path);
        let _ = fs::remove_file(path);
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_open_url(
    app: AppHandle,
    plugin_id: String,
    url: String,
) -> Result<(), String> {
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        PluginPermission::OpenUrl,
    )?;
    let parsed = tauri::Url::parse(url.trim()).map_err(|_| "Enter a valid HTTP or HTTPS URL.")?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("Only HTTP and HTTPS URLs can be opened.".into());
    }
    let target = parsed.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(&target, None::<&str>)
            .map_err(crate::error_message)
    })
    .await
    .map_err(crate::error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn install_plugin_from_folder(
    window: WebviewWindow,
) -> Result<ExtensionSettings, String> {
    let app = window.app_handle().clone();
    let Some(_guard) = crate::acquire_dialog_guard(&app) else {
        let registry = app.state::<Registry>();
        return Ok(registry.settings(&registry.config.read().unwrap()));
    };

    let dialog_window = window.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        dialog_window
            .dialog()
            .file()
            .set_title("Choose an extension folder (containing manifest.json)")
            .set_parent(&dialog_window)
            .blocking_pick_folder()
            .map(|p| p.into_path())
            .transpose()
    })
    .await
    .map_err(crate::error_message)?
    .map_err(crate::error_message)?;

    let Some(source_dir) = selected else {
        let registry = app.state::<Registry>();
        return Ok(registry.settings(&registry.config.read().unwrap()));
    };

    let validated = load_plugin_dir(&source_dir, ExtensionSource::User)?;
    let plugin_id = validated.manifest.id.clone();
    let user_dir = app.state::<Registry>().paths().user_dir.clone();
    let dest_dir = user_dir.join(&plugin_id);

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let staging_dir = user_dir.join(format!(".staging-{plugin_id}-{}", next_file_id()));
        if let Err(err) = copy_dir_recursive(&source_dir, &staging_dir) {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err);
        }
        if let Err(err) = load_plugin_dir(&staging_dir, ExtensionSource::User) {
            let _ = fs::remove_dir_all(&staging_dir);
            return Err(err);
        }
        if dest_dir.exists() {
            fs::remove_dir_all(&dest_dir).map_err(crate::error_message)?;
        }
        fs::rename(&staging_dir, &dest_dir).map_err(crate::error_message)?;
        Ok(())
    })
    .await
    .map_err(crate::error_message)??;

    let settings = reload_plugins_inner(&app)?;
    Ok(settings)
}

#[tauri::command]
#[specta::specta]
pub fn uninstall_plugin(
    app: AppHandle,
    plugin_id: String,
    purge_data: bool,
) -> Result<ExtensionSettings, String> {
    if !valid_slug(&plugin_id) {
        return Err("Invalid plugin id.".into());
    }
    let registry = app.state::<Registry>();
    let target = registry.paths().user_dir.join(&plugin_id);
    if !target.exists() {
        return Err("Only user-installed or overridden plugins can be removed.".into());
    }
    fs::remove_dir_all(&target).map_err(crate::error_message)?;

    if purge_data {
        let index = app.state::<Index>();
        let mut db = index.db.lock().unwrap();
        let _ = db.purge_plugin_data(&plugin_id);
        let data_dir = registry.paths().data_dir.join(&plugin_id);
        let _ = fs::remove_dir_all(data_dir);
    }

    reload_plugins_inner(&app)
}

#[tauri::command]
#[specta::specta]
pub fn reload_plugins(app: AppHandle) -> Result<ExtensionSettings, String> {
    reload_plugins_inner(&app)
}

fn reload_plugins_inner(app: &AppHandle) -> Result<ExtensionSettings, String> {
    let index = app.state::<Index>();
    let registry = app.state::<Registry>();
    let settings = {
        let db = index.db.lock().unwrap();
        registry.reload_plugins(&db)?
    };
    let _ = app.emit("beam://extensions-changed", ());
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;
    use tempfile::tempdir;

    fn write_sample_plugin(dir: &Path, id: &str, name: &str, entry: &str) {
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
                {{ "id": "list", "name": "My Todos", "subtitle": "Tasks", "keywords": ["todo"] }}
              ]
            }}"#
        );
        fs::write(dir.join("manifest.json"), manifest).unwrap();
    }

    #[test]
    fn rejects_reserved_ids_and_entry_traversal() {
        let dir = tempdir().unwrap();
        let bad_id = dir.path().join("calc");
        write_sample_plugin(&bad_id, "calculator", "Fake Calc", "dist/index.js");
        assert!(load_plugin_dir(&bad_id, ExtensionSource::User).is_err());

        let traversal = dir.path().join("trav");
        write_sample_plugin(&traversal, "sample", "Sample", "../secret.js");
        assert!(load_plugin_dir(&traversal, ExtensionSource::User).is_err());
    }

    #[test]
    fn user_plugin_overrides_bundled_plugin_and_falls_back_when_removed() {
        let dir = tempdir().unwrap();
        let paths = PluginPaths {
            bundled_dir: dir.path().join("bundled"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        write_sample_plugin(&paths.bundled_dir.join("todo"), "todo", "Bundled Todo", "dist/index.js");
        let (plugins, errors) = discover_plugins(&paths);
        assert!(errors.is_empty());
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].manifest.name, "Bundled Todo");
        assert_eq!(plugins[0].source, ExtensionSource::Bundled);
        assert!(!plugins[0].overriding_bundled);

        write_sample_plugin(&paths.user_dir.join("todo"), "todo", "Hot-Swapped Todo", "dist/index.js");
        let (plugins, errors) = discover_plugins(&paths);
        assert!(errors.is_empty());
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].manifest.name, "Hot-Swapped Todo");
        assert_eq!(plugins[0].source, ExtensionSource::User);
        assert!(plugins[0].overriding_bundled);

        fs::remove_dir_all(paths.user_dir.join("todo")).unwrap();
        let (plugins, _) = discover_plugins(&paths);
        assert_eq!(plugins[0].manifest.name, "Bundled Todo");
        assert_eq!(plugins[0].source, ExtensionSource::Bundled);
    }

    #[test]
    fn kv_and_files_are_isolated_per_plugin() {
        let dir = tempdir().unwrap();
        let mut db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
        db.plugin_kv_set("todo", "items", "[1,2]").unwrap();
        db.plugin_kv_set("other", "items", "[9]").unwrap();
        assert_eq!(db.plugin_kv_get("todo", "items").unwrap().as_deref(), Some("[1,2]"));
        assert_eq!(db.plugin_kv_get("other", "items").unwrap().as_deref(), Some("[9]"));
        assert_eq!(db.plugin_kv_list("todo").unwrap(), vec!["items".to_owned()]);

        db.plugin_file_insert(&PluginFileRecord {
            id: "f1".into(),
            plugin_id: "todo".into(),
            name: "spec.pdf".into(),
            rel_path: "f1-spec.pdf".into(),
            size_bytes: 1024,
            created_at: 100,
        })
        .unwrap();
        assert!(db.plugin_file_get("other", "f1").unwrap().is_none());
        assert!(db.plugin_file_get("todo", "f1").unwrap().is_some());

        let purged = db.purge_plugin_data("todo").unwrap();
        assert_eq!(purged, vec!["f1-spec.pdf".to_owned()]);
        assert!(db.plugin_kv_get("todo", "items").unwrap().is_none());
        assert_eq!(db.plugin_kv_get("other", "items").unwrap().as_deref(), Some("[9]"));
    }
}
