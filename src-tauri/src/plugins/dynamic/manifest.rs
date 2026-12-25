use super::*;
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum PluginSource {
    Builtin,
    Bundled,
    User,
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
    pub panel_id: Option<String>,
    #[serde(default = "default_accepts_argument")]
    pub accepts_argument: bool,
    #[serde(skip)]
    title: crate::core::title::Title,
    #[serde(skip)]
    search_text: String,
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
pub struct SearchExampleSpec {
    pub preview: Option<ExamplePreview>,
    pub command_id: String,
    pub argument: Option<String>,
    pub description: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginSettingsAction {
    pub command_id: String,
    pub label: String,
    pub description: String,
}

// These fields can be omitted, but an explicit null is invalid.
fn optional_field<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    #[serde(default)]
    pub widgets: Vec<widgets::WidgetSpec>,
    pub settings_view: Option<String>,
    #[serde(default)]
    pub initial_items: Vec<DynamicItem>,
    pub settings_action: Option<PluginSettingsAction>,
    pub presentation: Option<PluginPresentation>,
    #[serde(default, deserialize_with = "optional_field")]
    pub alias_group: Option<AliasGroup>,
    #[serde(default, deserialize_with = "optional_field")]
    primary_command: Option<String>,
    #[serde(default)]
    alternate_names: Vec<String>,
    pub showcase: Option<String>,
    pub search_example: Option<SearchExampleSpec>,
    pub api_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_icon")]
    pub icon: String,
    pub icon_file: Option<String>,
    pub entry: String,
    #[serde(default)]
    pub permissions: Vec<PluginPermission>,
    #[serde(default)]
    pub network_domains: Vec<String>,
    pub network_endpoint_preference: Option<String>,
    pub network_profiles: Option<NetworkProfiles>,
    pub oauth: Option<OAuthConfig>,
    #[serde(default)]
    pub preferences: Vec<PluginFieldSpec>,
    pub commands: Vec<PluginCommandSpec>,
    #[serde(default)]
    pub tools: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginPresentation {
    pub mode: String,
    pub window: PluginWindowSpec,
    pub new_tab_command: String,
    pub open_tab_command: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginWindowSpec {
    pub layout: String,
    pub width: u32,
    pub height: u32,
    pub min_width: u32,
    pub min_height: u32,
}

fn default_accepts_argument() -> bool {
    true
}

fn default_icon() -> String {
    "puzzle".into()
}

#[derive(Clone, Debug, PartialEq, Serialize, Type)]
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
        let user_dir = app_data.join("plugins");
        let data_dir = app_data.join("plugin-data");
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
    #[cfg(debug_assertions)]
    {
        let dev_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("plugins");
        if dev_dir.is_dir() {
            return dev_dir;
        }
    }
    if let Ok(resource_dir) = app.path().resource_dir() {
        for candidate in [
            resource_dir.join("resources").join("plugins"),
            resource_dir.join("plugins"),
        ] {
            if candidate.is_dir() {
                return candidate;
            }
        }
    }
    app.path()
        .resource_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("resources")
        .join("plugins")
}

#[derive(Clone, Debug)]
pub struct DynamicPlugin {
    pub manifest: PluginManifest,
    entry_names: Vec<String>,
    pub root_dir: PathBuf,
    pub entry_path: PathBuf,
    pub icon_webp: Option<std::sync::Arc<str>>,
    pub source: PluginSource,
    pub overriding_bundled: bool,
    pub fingerprint: u32,
    worker_digest: Option<[u8; 32]>,
    pub search_digest: Option<String>,
}

fn worker_digest(code: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(code).into()
}

impl DynamicPlugin {
    pub(super) fn tool_identity(&self) -> Option<[u8; 32]> {
        self.worker_digest.filter(|_| self.manifest.tools)
    }

    pub fn has_permission(&self, permission: PluginPermission) -> bool {
        self.manifest.permissions.contains(&permission)
    }

    pub fn read_bundle_code(&self) -> Result<String, String> {
        let meta = fs::metadata(&self.entry_path)
            .map_err(|err| format!("Plugin entry is unreadable: {err}"))?;
        if meta.len() > MAX_BUNDLE_BYTES {
            return Err("Plugin bundle exceeds the 4 MB size limit.".into());
        }
        let code = fs::read_to_string(&self.entry_path)
            .map_err(|err| format!("Could not read plugin bundle: {err}"))?;
        if self.search_digest.as_ref().is_some_and(|d| *d != search_identity(code.as_bytes())) {
            return Err("Search worker changed. Reload the plugin.".into());
        }
        if self.worker_digest.is_some_and(|digest| digest != worker_digest(code.as_bytes())) {
            return Err("The plugin changed on disk. Reload it before using it.".into());
        }
        Ok(code)
    }

    fn primary_for_name(&self, normalized: &str) -> Option<&str> {
        self.manifest.primary_command.as_deref()
            .filter(|_| self.entry_names.iter().any(|name| name == normalized))
    }

    // A panel title or alternate plugin name can start with a sibling command's alias.
    fn named_panel(&self, normalized: &str, primary: Option<&str>, config: &Config) -> Option<&str> {
        self.manifest.commands.iter().find(|cmd| {
            cmd.panel_id.is_some() && primary.map_or(normalized == cmd.title.lower, |id| id == cmd.id)
                && config.options.commands.get(&self.command_full_id(&cmd.id)).is_some_and(|o| o.enabled)
        }).map(|cmd| cmd.id.as_str())
    }

    pub(super) fn command_full_id(&self, command_id: &str) -> String {
        format!("beam.{}/{}", self.manifest.id, command_id)
    }
}

impl Plugin for DynamicPlugin {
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
        let mut fields: Vec<_> = self.manifest
            .preferences
            .iter()
            .filter_map(|spec| {
                let mut field = spec_to_field(spec)?;
                if self.manifest.network_endpoint_preference.is_some() && spec.field_type == "text" {
                    field.value = spec.default.trim().to_owned();
                }
                if self.manifest.network_endpoint_preference.as_ref() == Some(&spec.key) {
                    field.control = Control::Endpoint;
                }
                Some(field)
            })
            .collect();
        if self.manifest.network_endpoint_preference.is_some() {
            fields.extend([
                Field::new("HTTP requests", "network.timeout", "Timeout (seconds)", Control::Number { min: 1, max: 90 }, "90"),
                Field::select("HTTP requests", "network.proxy", "Proxy", &["Automatic", "Direct", "Custom"]),
                Field::new("HTTP requests", "network.proxyUrl", "Proxy URL", Control::Proxy, ""),
            ]);
        }
        fields
    }

    fn search_example(&self, config: &Config) -> Option<UsageExample> {
        let spec = self.manifest.search_example.as_ref()?;
        let cmd = self
            .manifest
            .commands
            .iter()
            .find(|cmd| cmd.id == spec.command_id)?;
        let alias = self.preferred_alias(config, cmd)?;
        let mut description = spec.description.clone();
        // A grouped shortcut can take more of the launcher's 256 UTF-16 units.
        let use_name = alias.is_empty() || spec.argument.as_ref().is_some_and(|arg| {
            alias.len() + 1 + arg.trim().encode_utf16().count() > 256
        });
        let input = if use_name {
            if spec.argument.is_some() {
                description = format!(
                    "Select {} and press Enter to open it without an argument.",
                    cmd.name
                );
            }
            cmd.name.clone()
        } else if let Some(argument) = &spec.argument {
            format!("{} {}", alias, argument.trim())
        } else {
            alias.clone()
        };
        let preview = if use_name && spec.argument.is_some() {
            None
        } else {
            spec.preview.clone()
        };
        Some(UsageExample {
            input,
            description,
            preview,
        })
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
        let normalized = query.trim().to_lowercase();
        let group = self.group_match(config, query);
        let primary = self.primary_for_name(&normalized);
        let panel = self.named_panel(&normalized, primary, config);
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
            let id = Some(cmd.id.as_str());
            let entry = group.is_none() && primary == id;
            // A complete plugin name must not become a shortcut argument.
            let shortcut = group.is_none() && options.named_argument(query, &cmd.name)
                .is_some_and(|arg| arg.is_empty() || (!entry && panel.is_none()));
            let exact = match &group {
                Some(matched) => matched.target == id,
                None => shortcut || (!entry && panel == id),
            };
            let hint = group.as_ref().and_then(|matched| matched.hint(&cmd.id));
            // Within a group, only suggest matching subcommands. Favorites reopen by title.
            if group.is_some() && hint.is_none() && !query.eq_ignore_ascii_case(&cmd.name) {
                continue;
            }
            // The prefix names the plugin, so keep its declared command order.
            let tier = if hint.is_some() { None } else { cmd.title.classify(&normalized) };
            if primary.is_none() && !exact && hint.is_none() && tier.is_none()
                && !super::super::matches_lowercase_terms(&normalized, &cmd.search_text)
            {
                continue;
            }
            let label = if cmd.label.trim().is_empty() {
                "Open Command"
            } else {
                cmd.label.trim()
            };
            let mut row = self.row(&cmd.id, &cmd.name, &cmd.subtitle, label);
            row.source = self.source;
            row.plugin_match = Some(if entry && !exact {
                PluginMatch::Entry
            } else {
                PluginMatch::Command
            });
            row.exact = exact;
            row.alias_hint = hint.or_else(|| shortcut.then_some(options.alias));
            row.version = self.fingerprint;
            row.match_tier = tier.unwrap_or(crate::core::search::MatchTier::Path);
            rows.push(row);
        }
        if group.is_none() {
            self.search_widgets(&normalized, rows);
        }
    }

    fn run(&self, config: &Config, request: &Invocation) -> Result<Effect, String> {
        let Some(cmd_key) = request
            .id
            .strip_prefix(&format!("beam.{}/", self.manifest.id))
        else {
            return Err("Unknown plugin command".into());
        };
        if cmd_key.starts_with("widget/") {
            return self.widget_command(cmd_key).map(|(_, effect)| effect)
                .ok_or_else(|| "Widget unavailable.".into());
        }
        let cmd = self
            .manifest
            .commands
            .iter()
            .find(|c| c.id == cmd_key)
            .ok_or("Plugin command unavailable")?;
        if let Some(panel_id) = &cmd.panel_id {
            return Ok(Effect::OpenPanel {
                plugin_id: self.manifest.id.clone(),
                command_id: cmd.id.clone(),
                revision: self.fingerprint,
                panel_id: panel_id.clone(),
                title: cmd.name.clone(),
            });
        }
        let normalized = request.query.trim().to_lowercase();
        let primary = self.primary_for_name(&normalized);
        let inline = match self.group_match(config, &request.query) {
            Some(matched) => (matched.target == Some(cmd.id.as_str())).then_some(matched.argument),
            None if primary == Some(&cmd.id) || self.named_panel(&normalized, primary, config).is_some() => None,
            None => config.options.commands.get(&self.command_full_id(&cmd.id))
                .and_then(|opts| opts.named_argument(&request.query, &cmd.name)),
        }
        .filter(|arg| !arg.is_empty())
        .map(str::to_owned);
        // Matching a shortcut and accepting its trailing text are independent.
        let argument = inline
            .or_else(|| request.argument.clone())
            .filter(|_| cmd.accepts_argument);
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

fn load_icon(root: &Path, manifest: &PluginManifest) -> Result<Option<std::sync::Arc<str>>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::io::Read;
    let Some(name) = &manifest.icon_file else { return Ok(None) };
    if name != "icon.webp" {
        return Err("Expected iconFile to be icon.webp.".into());
    }
    let path = root.join(name);
    let invalid = "Expected icon.webp to be a static 128×128 WebP up to 24 KiB.";
    if !path.symlink_metadata().is_ok_and(|info| info.is_file() && info.len() <= 24 * 1024) {
        return Err(invalid.into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path).map_err(crate::error_message)?
        .take(24 * 1024 + 1).read_to_end(&mut bytes).map_err(crate::error_message)?;
    if !valid_plugin_icon(&bytes) {
        return Err(invalid.into());
    }
    Ok(Some(STANDARD.encode(bytes).into()))
}

#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginArtwork {
    id: String,
    icon: String,
    icon_webp: String,
}

// Keep image bytes out of search results and worker preferences.
#[tauri::command]
#[specta::specta]
pub fn installed_plugin_artwork(registry: tauri::State<Registry>) -> Vec<PluginArtwork> {
    registry.config.read().unwrap().plugins.iter().filter_map(|plugin| {
        Some(PluginArtwork {
            id: plugin.manifest.id.clone(),
            icon: plugin.manifest.icon.clone(),
            icon_webp: plugin.icon_webp.as_ref()?.to_string(),
        })
    }).collect()
}

pub fn load_plugin_dir(dir: &Path, source: PluginSource) -> Result<DynamicPlugin, String> {
    let root_dir =
        fs::canonicalize(dir).map_err(|err| format!("Could not access plugin directory: {err}"))?;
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
    validate_network(&manifest)?;
    widgets::validate(&manifest)?;
    manifest.id = manifest.id.trim().to_owned();
    manifest.name = manifest.name.trim().to_owned();
    manifest.version = manifest.version.trim().to_owned();
    if !valid_slug(&manifest.id) {
        return Err(
            "Plugin id must start with a lowercase letter and use only lowercase letters, digits, hyphens, or underscores."
                .into(),
        );
    }
    if manifest.id == AI_ID && source != PluginSource::Builtin {
        return Err("Beam AI is built in. No installation is needed.".into());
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

    let mut seen_aliases = HashSet::new();
    let mut seen_cmds = HashSet::new();
    for cmd in &mut manifest.commands {
        cmd.title = crate::core::title::Title::new(&cmd.name);
        cmd.search_text = format!("{} {} {} {}", manifest.name, cmd.name, cmd.subtitle, cmd.keywords.join(" ")).to_lowercase();
        CommandOptions::validate_alias(&cmd.alias)?;
        if !cmd.alias.is_empty() && !seen_aliases.insert(cmd.alias.to_ascii_lowercase()) {
            return Err(format!("Duplicate alias “{}”.", cmd.alias));
        }
        if let Some(panel) = &cmd.panel_id {
            if manifest.presentation.is_none() || !valid_slug(panel) {
                return Err("A panel command requires a valid panelId and detachable presentation.".into());
            }
        }
        if !valid_slug(&cmd.id) {
            return Err(format!("Invalid command id “{}”.", cmd.id));
        }
        if !seen_cmds.insert(cmd.id.clone()) {
            return Err(format!("Duplicate command id “{}”.", cmd.id));
        }
        if cmd.name.trim().is_empty() || cmd.name.chars().count() > 80 {
            return Err(format!(
                "Command “{}” requires a name (1–80 chars).",
                cmd.id
            ));
        }
    }

    if manifest.primary_command.is_none() && manifest.commands.len() == 1 {
        manifest.primary_command = Some(manifest.commands[0].id.clone());
    }
    if manifest.primary_command.as_ref().is_some_and(|id| !seen_cmds.contains(id)) {
        return Err("primaryCommand must reference a declared launcher command.".into());
    }
    if !manifest.alternate_names.is_empty() && manifest.primary_command.is_none() {
        return Err("Multiple commands require a primaryCommand to use alternateNames.".into());
    }
    let mut entry_names = vec![manifest.name.to_lowercase()];
    for name in &manifest.alternate_names {
        if name.trim().is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
            return Err("Each alternate name must be 1–64 characters on a single line.".into());
        }
        entry_names.push(name.trim().to_lowercase());
    }

    if let Some(action) = &manifest.settings_action {
        let valid = |s: &str, max| {
            !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)
        };
        if !valid_slug(&action.command_id)
            || seen_cmds.contains(&action.command_id)
            || !valid(&action.label, 48)
            || !valid(&action.description, 160)
        {
            return Err("Invalid settingsAction or duplicate command ID.".into());
        }
    }
    if let Some(p) = &manifest.presentation {
        let w = &p.window;
        if p.mode != "detachable" || w.layout != "tabs"
            || !seen_cmds.contains(&p.new_tab_command)
            || !seen_cmds.contains(&p.open_tab_command)
            || !(320..=w.width).contains(&w.min_width)
            || !(240..=w.height).contains(&w.min_height)
            || w.width > 4096 || w.height > 4096
        {
            return Err("Invalid tabbed window presentation.".into());
        }
    }
    if let Some(group) = &manifest.alias_group {
        group.validate_manifest(&manifest.commands)?;
    }
    if let Some(example) = &manifest.search_example {
        if example.preview.as_ref().is_some_and(|p| !p.valid()) {
            return Err("searchExample.preview.text must be 1–160 characters.".into());
        }
        let Some(command) = manifest.commands.iter().find(|cmd| cmd.id == example.command_id) else {
            return Err("searchExample.commandId must reference a declared command.".into());
        };
        if !command.accepts_argument && example.argument.is_some() {
            return Err("An open-only command cannot use searchExample.argument.".into());
        }
        if example.description.trim().is_empty() || example.description.chars().count() > 240 {
            return Err("searchExample.description must be 1–240 characters.".into());
        }
        if example.argument.as_ref().is_some_and(|arg| {
            arg.trim().is_empty() || arg.encode_utf16().count() > 223 || arg.contains(['\r', '\n'])
        }) {
            return Err("searchExample.argument must be a single line of 1–223 characters.".into());
        }
    }

    let mut seen_fields = HashSet::new();
    for pref in &manifest.preferences {
        if !valid_slug(&pref.key) || !seen_fields.insert(pref.key.clone()) {
            return Err(format!(
                "Invalid or duplicate preference key “{}”.",
                pref.key
            ));
        }
        if spec_to_field(pref).is_none() {
            return Err(format!(
                "Preference “{}” has an unsupported type or missing options.",
                pref.key
            ));
        }
    }

    validate_search_manifest(&manifest)?;
    let entry_rel = Path::new(manifest.entry.trim());
    if entry_rel.as_os_str().is_empty() || entry_rel.is_absolute() {
        return Err("Plugin entry must be a relative path inside the plugin directory.".into());
    }
    if entry_rel.components().any(|c| {
        matches!(
            c,
            std::path::Component::ParentDir
                | std::path::Component::RootDir
                | std::path::Component::Prefix(_)
        )
    }) {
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

    let icon_webp = load_icon(&root_dir, &manifest)?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    if let Some(icon) = &icon_webp { icon.hash(&mut hasher); }
    raw_manifest.hash(&mut hasher);
    entry_meta.len().hash(&mut hasher);
    if let Ok(modified) = entry_meta.modified() {
        if let Ok(dur) = modified.duration_since(UNIX_EPOCH) {
            dur.as_nanos().hash(&mut hasher);
        }
    }
    let worker_digest = if manifest.tools || !manifest.widgets.is_empty() {
        let digest = worker_digest(&fs::read(&entry_path).map_err(|e| e.to_string())?);
        digest.hash(&mut hasher);
        Some(digest)
    } else {
        None
    };
    let search_digest = if manifest.permissions.contains(&PluginPermission::LiveSearch) {
        let digest = search_identity(&fs::read(&entry_path).map_err(|e| e.to_string())?);
        digest.hash(&mut hasher);
        Some(digest)
    } else { None };
    let fingerprint = (hasher.finish() as u32).max(1);

    Ok(DynamicPlugin {
        entry_names,
        search_digest,
        worker_digest,
        icon_webp,
        root_dir,
        manifest,
        entry_path,
        source,
        overriding_bundled: false,
        fingerprint,
    })
}

pub fn discover_plugins(paths: &PluginPaths) -> (Vec<DynamicPlugin>, Vec<PluginLoadError>) {
    discover_changed(paths, None, &[])
}

pub(super) fn discover_changed(
    paths: &PluginPaths,
    changed: Option<&HashSet<String>>,
    previous: &[DynamicPlugin],
) -> (Vec<DynamicPlugin>, Vec<PluginLoadError>) {
    let mut by_id: HashMap<String, DynamicPlugin> = HashMap::new();
    let mut bundled_ids: HashSet<String> = HashSet::new();
    let mut errors = Vec::new();

    for (dir, source) in [
        (&paths.bundled_dir, PluginSource::Bundled),
        (&paths.user_dir, PluginSource::User),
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
            // Keep old installations on disk for downgrades. Never execute the override.
            if folder_name == AI_ID && source == PluginSource::User { continue; }
            let source = if folder_name == AI_ID { PluginSource::Builtin } else { source };
            if folder_name.starts_with('.') {
                continue;
            }
            let cached = previous.iter().find(|p| {
                p.source == source
                    && p.manifest.id == folder_name
                    && changed.is_some_and(|ids| !ids.contains(&folder_name))
            });
            match cached
                .cloned()
                .map(Ok)
                .unwrap_or_else(|| load_plugin_dir(&subdir, source))
            {
                Ok(plugin) if plugin.manifest.id != folder_name => {
                    errors.push(PluginLoadError {
                        folder: folder_name,
                        message: format!(
                            "Rename this folder to match the plugin ID “{}”.",
                            plugin.manifest.id
                        ),
                    });
                }
                Ok(mut plugin) => {
                    if source == PluginSource::Bundled {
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

#[test]
fn shared_sdk_manifest_cases_match_desktop_loader() {
    let cases: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../tests/fixtures/plugin-manifests.json"
    ))
    .unwrap();
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join("dist")).unwrap();
    fs::write(dir.path().join("dist/index.js"), "// fixture").unwrap();
    for case in cases["cases"].as_array().unwrap() {
        let mut manifest = cases["base"].clone();
        for (key, value) in case["patch"].as_object().unwrap() {
            manifest[key] = value.clone();
        }
        fs::write(dir.path().join("manifest.json"), manifest.to_string()).unwrap();
        let loaded = load_plugin_dir(dir.path(), PluginSource::User);
        assert_eq!(loaded.is_ok(), case["valid"].as_bool().unwrap(), "{case}");
    }
}
