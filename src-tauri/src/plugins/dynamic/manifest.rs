use super::*;
use crate::{core::search::MatchTier, plugins::STALE_COMMAND};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum PluginSource {
    Builtin,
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
    pub capture: Option<String>,
    pub panel_id: Option<String>,
    #[serde(default = "default_accepts_argument")]
    pub accepts_argument: bool,
    #[serde(skip)]
    pub(super) full_id: String,
    #[serde(skip)]
    pub(super) title: crate::core::title::Title,
    #[serde(skip)]
    pub(super) search_text: String,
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
    #[serde(default, deserialize_with = "optional_field")]
    pub previous_id: Option<String>,
    #[serde(default)]
    pub legacy_ids: Vec<String>,
    #[serde(default, deserialize_with = "optional_field")]
    pub capture_settings: Option<capture::Settings>,
    #[serde(default)]
    pub widgets: Vec<widgets::WidgetSpec>,
    #[serde(default, deserialize_with = "optional_field")]
    pub workspace: Option<WorkspaceSpec>,
    pub settings_view: Option<String>,
    #[serde(default, deserialize_with = "optional_field")]
    pub registered_commands: Option<Registration>,
    pub settings_action: Option<PluginSettingsAction>,
    pub presentation: Option<PluginPresentation>,
    #[serde(default, deserialize_with = "optional_field")]
    pub alias_group: Option<AliasGroup>,
    #[serde(default, deserialize_with = "optional_field")]
    pub subcommand_paths: Option<HashMap<String, Vec<String>>>,
    #[serde(default, deserialize_with = "optional_field")]
    pub(super) primary_command: Option<String>,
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
    #[serde(default, deserialize_with = "optional_field")]
    pub transfer: Option<Transfer>,
}

impl PluginManifest {
    pub(super) fn previous_ids(&self) -> impl Iterator<Item = &str> {
        self.previous_id
            .iter()
            .chain(&self.legacy_ids)
            .map(String::as_str)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Transfer {
    pub format: String,
    pub direction: String,
    pub key: String,
    pub description: String,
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
    pub builtin_dir: PathBuf,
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

        #[cfg(debug_assertions)]
        let builtin_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/plugins");
        #[cfg(not(debug_assertions))]
        let builtin_dir = app
            .path()
            .resource_dir()
            .map_err(crate::error_message)?
            .join("resources/plugins");
        Ok(Self {
            builtin_dir,
            user_dir,
            data_dir,
        })
    }

    pub fn plugin_files_dir(&self, plugin_id: &str) -> PathBuf {
        self.data_dir.join(plugin_id).join("files")
    }
}

#[derive(Clone, Debug)]
pub struct DynamicPlugin {
    pub manifest: PluginManifest,
    entry_names: Vec<String>,
    pub root_dir: PathBuf,
    pub entry_path: PathBuf,
    pub icon_webp: Option<std::sync::Arc<str>>,
    pub source: PluginSource,
    pub fingerprint: u32,
    pub(super) worker_digest: Option<[u8; 32]>,
    pub search_digest: Option<String>,
}

fn worker_digest(code: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(code).into()
}

// Search and invocation share one interpretation of titles, aliases and arguments.
struct CommandQuery<'a> {
    text: &'a str,
    normalized: String,
    group: Option<aliases::GroupMatch<'a>>,
    primary: Option<&'a str>,
    panel: Option<&'a str>,
}

struct CommandMatch<'a> {
    exact: bool,
    entry: bool,
    hint: Option<String>,
    tier: MatchTier,
    argument: Option<&'a str>,
}

impl<'a> CommandQuery<'a> {
    fn new(plugin: &'a DynamicPlugin, config: &'a Config, text: &'a str) -> Self {
        let normalized = text.trim().to_lowercase();
        let primary = plugin.primary_for_name(&normalized);
        let panel = plugin.named_panel(&normalized, primary, config);
        Self {
            text,
            normalized,
            group: plugin.group_match(config, text),
            primary,
            panel,
        }
    }

    fn match_command(
        &self,
        cmd: &PluginCommandSpec,
        config: &Config,
        saved: Option<&RegisteredCommand>,
    ) -> Option<CommandMatch<'a>> {
        let options = saved
            .map(|entry| &entry.options)
            .or_else(|| config.options.commands.get(&cmd.full_id));
        if options.is_some_and(|o| !o.enabled) {
            return None;
        }
        let id = Some(cmd.id.as_str());
        let entry = self.group.is_none() && self.primary == id;
        let mut hint = self.group.as_ref().and_then(|g| g.hint(&cmd.id));
        // A favorite reopens by its title even if that starts with a group alias.
        if self.group.is_some() && hint.is_none() && !self.text.eq_ignore_ascii_case(&cmd.name) {
            return None;
        }
        let (exact, argument) = if let Some(group) = &self.group {
            let exact = group.target == id;
            if exact && !cmd.accepts_argument && !group.argument.is_empty() {
                return None;
            }
            (exact, exact.then_some(group.argument))
        } else {
            let arg = options.and_then(|opt| opt.named_argument(self.text, &cmd.name));
            // A complete plugin or panel name must not become a shortcut argument.
            let shortcut = arg.is_some_and(|s| s.is_empty() || (!entry && self.panel.is_none()));
            if shortcut {
                hint = options.map(|opt| opt.alias.clone());
            }
            (
                shortcut || (!entry && self.panel == id),
                arg.filter(|_| shortcut),
            )
        };
        if let Some(entry) = saved {
            if argument.is_some_and(|arg| !arg.is_empty()) && !cmd.accepts_argument {
                return None;
            }
            if !entry.prompt
                && entry.item.argument_prompt.is_some()
                && argument.is_none_or(str::is_empty)
            {
                return None;
            }
        }
        let fuzzy = saved.is_none_or(|entry| entry.fuzzy);
        // Keep a group's declared command order.
        let tier = if (self.group.is_some() && hint.is_some())
            || saved.is_some_and(|entry| !entry.match_names)
            || (!fuzzy && !cmd.title.lower.contains(&self.normalized))
        {
            None
        } else {
            cmd.title.classify(&self.normalized)
        };
        if (saved.is_some() || self.primary.is_none())
            && !exact
            && hint.is_none()
            && tier.is_none()
            && !crate::plugins::matches_lowercase_terms(&self.normalized, &cmd.search_text, fuzzy)
        {
            return None;
        }
        Some(CommandMatch {
            exact,
            entry: entry && !exact,
            hint,
            tier: tier.unwrap_or(MatchTier::Path),
            argument: argument.filter(|s| !s.is_empty()),
        })
    }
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
        if self
            .search_digest
            .as_ref()
            .is_some_and(|d| *d != search_identity(code.as_bytes()))
        {
            return Err("Search worker changed. Reload the plugin.".into());
        }
        if self
            .worker_digest
            .is_some_and(|digest| digest != worker_digest(code.as_bytes()))
        {
            return Err("The plugin changed on disk. Reload it before using it.".into());
        }
        Ok(code)
    }

    fn primary_for_name(&self, normalized: &str) -> Option<&str> {
        self.manifest
            .primary_command
            .as_deref()
            .filter(|_| self.entry_names.iter().any(|name| name == normalized))
    }

    // A panel title or alternate plugin name can start with a sibling command's alias.
    fn named_panel(
        &self,
        normalized: &str,
        primary: Option<&str>,
        config: &Config,
    ) -> Option<&str> {
        self.manifest
            .commands
            .iter()
            .find(|cmd| {
                cmd.panel_id.is_some()
                    && primary.map_or(normalized == cmd.title.lower, |id| id == cmd.id)
                    && config
                        .options
                        .commands
                        .get(&cmd.full_id)
                        .is_none_or(|o| o.enabled)
            })
            .map(|cmd| cmd.id.as_str())
    }

    fn launcher_commands<'a>(
        &'a self,
        config: &'a Config,
    ) -> impl Iterator<Item = (&'a PluginCommandSpec, Option<&'a RegisteredCommand>)> {
        self.manifest.commands.iter().map(|cmd| (cmd, None)).chain(
            config
                .items
                .get(self.id())
                .into_iter()
                .flat_map(|items| items.values())
                .map(|entry| (&entry.spec, Some(entry))),
        )
    }

    fn command_row(
        &self,
        cmd: &PluginCommandSpec,
        saved: Option<&RegisteredCommand>,
        config: &Config,
    ) -> CommandRow {
        let label = cmd.label.trim();
        let mut row = self.row(
            &cmd.id,
            &cmd.name,
            &cmd.subtitle,
            if label.is_empty() {
                "Open Command"
            } else {
                label
            },
        );
        row.source = self.source;
        if let Some(entry) = saved {
            row.registration = Some(config.revision);
            row.icon = if entry.show_icon {
                entry.item.icon.clone()
            } else {
                String::new()
            };
        }
        row.version = self.fingerprint;
        row.plugin_match = Some(PluginMatch::Command);
        row
    }

    pub(super) fn enabled_command(&self, key: &str, config: &Config) -> Option<&PluginCommandSpec> {
        self.manifest
            .commands
            .iter()
            .find(|cmd| cmd.id == key)
            .filter(|cmd| {
                config
                    .options
                    .commands
                    .get(&cmd.full_id)
                    .is_none_or(|o| o.enabled)
            })
    }

    pub(in crate::plugins) fn favorite(&self, key: &str, config: &Config) -> Option<CommandRow> {
        if let Some(cmd) = self.enabled_command(key, config) {
            return Some(self.command_row(cmd, None, config));
        }
        if let Some(entry) = config.items.get(self.id()).and_then(|items| items.get(key)) {
            return (entry.item.enabled && (entry.prompt || entry.item.argument_prompt.is_none()))
                .then(|| self.command_row(&entry.spec, Some(entry), config));
        }
        self.widget_command(key).map(|cmd| cmd.row(self))
    }

    pub(in crate::plugins) fn fields(&self) -> Vec<Field> {
        let mut fields: Vec<_> = self
            .manifest
            .preferences
            .iter()
            .filter_map(|spec| {
                let mut field = spec_to_field(spec)?;
                if self.manifest.network_endpoint_preference.is_some() && spec.field_type == "text"
                {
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
                Field::new(
                    "HTTP requests",
                    "network.timeout",
                    "Timeout (seconds)",
                    Control::Number { min: 1, max: 90 },
                    "90",
                ),
                Field::select(
                    "HTTP requests",
                    "network.proxy",
                    "Proxy",
                    &["Automatic", "Direct", "Custom"],
                ),
                Field::new(
                    "HTTP requests",
                    "network.proxyUrl",
                    "Proxy URL",
                    Control::Proxy,
                    "",
                ),
            ]);
        }
        fields
    }

    pub(in crate::plugins) fn search_example(&self, config: &Config) -> Option<UsageExample> {
        let spec = self.manifest.search_example.as_ref()?;
        let cmd = self
            .manifest
            .commands
            .iter()
            .find(|cmd| cmd.id == spec.command_id)?;
        let alias = self.preferred_alias(config, cmd)?;
        let mut description = spec.description.clone();
        // A grouped shortcut can take more of the launcher's 256 UTF-16 units.
        let use_name = alias.is_empty()
            || spec
                .argument
                .as_ref()
                .is_some_and(|arg| alias.len() + 1 + arg.trim().encode_utf16().count() > 256);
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

    pub(in crate::plugins) fn commands(&self) -> Vec<CommandSetting> {
        self.manifest
            .commands
            .iter()
            .map(|cmd| CommandSetting {
                grouped: self.manifest.alias_group.is_some(),
                id: cmd.full_id.clone(),
                name: cmd.name.clone(),
                options: CommandOptions {
                    alias: cmd.alias.clone(),
                    enabled: true,
                },
            })
            .collect()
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

    fn search(&self, query: &str, scope: SearchScope, config: &Config, rows: &mut Vec<CommandRow>) {
        if scope != SearchScope::All {
            return;
        }
        let query = CommandQuery::new(self, config, query);
        for (cmd, saved) in self.launcher_commands(config) {
            let Some(hit) = query.match_command(cmd, config, saved) else {
                continue;
            };
            let mut row = self.command_row(cmd, saved, config);
            if hit.argument.is_none() && saved.is_some_and(|s| s.item.argument_prompt.is_some()) {
                row.actions[0].label = "Enter Argument".into();
            }
            if query.group.is_some() && hit.hint.is_some() {
                row.plugin_match = Some(PluginMatch::Grouped);
            } else if hit.entry {
                row.plugin_match = Some(PluginMatch::Entry);
            }
            row.exact = hit.exact;
            row.alias_hint = hit.hint;
            row.match_tier = hit.tier;
            rows.push(row);
        }
        if query.group.is_none() {
            self.search_widgets(&query.normalized, rows);
        }
    }

    fn resolve(&self, key: &str, config: &Config, request: &Invocation) -> Result<Effect, String> {
        if request.scope != SearchScope::All || request.version != self.fingerprint {
            return Err(STALE_COMMAND.into());
        }
        let query = CommandQuery::new(self, config, &request.query);
        if let Some(widget) = self.widget_command(key) {
            return widget
                .resolve(self, &query.normalized)
                .ok_or_else(|| STALE_COMMAND.into());
        }
        let saved = config
            .items
            .get(self.id())
            .and_then(|entries| entries.get(key));
        let cmd = saved
            .map(|entry| &entry.spec)
            .or_else(|| self.enabled_command(key, config))
            .ok_or(STALE_COMMAND)?;
        if request.registration != saved.map(|_| config.revision) {
            return Err(STALE_COMMAND.into());
        }
        // A pin can still open by title when name matching is disabled.
        let inline = if saved.is_some_and(|entry| entry.item.enabled && request.query == cmd.name) {
            None
        } else {
            query
                .match_command(cmd, config, saved)
                .ok_or(STALE_COMMAND)?
                .argument
        };
        if cmd.capture.is_some() {
            return Ok(Effect::Capture {
                plugin: self.id().into(),
                command: cmd.id.clone(),
                revision: self.fingerprint,
            });
        }
        if let Some(panel_id) = &cmd.panel_id {
            return Ok(Effect::OpenPanel {
                plugin_id: self.manifest.id.clone(),
                command_id: cmd.id.clone(),
                revision: self.fingerprint,
                panel_id: panel_id.clone(),
                title: cmd.name.clone(),
            });
        }
        let (command_id, icon, argument) = if let Some(entry) = saved {
            let reg = self
                .manifest
                .registered_commands
                .as_ref()
                .ok_or(STALE_COMMAND)?;
            let argument = match (&entry.item.argument_prompt, inline) {
                (Some(_), None) if !entry.prompt => return Err(STALE_COMMAND.into()),
                (Some(label), None) => {
                    let Some(value) = request.argument.as_deref().filter(|s| !s.trim().is_empty())
                    else {
                        return Ok(Effect::Prompt(label.clone()));
                    };
                    Some(value)
                }
                _ => inline,
            };
            // Only a completed invocation reaches the handler. Never forward the search text.
            let input = serde_json::json!({
                "id": cmd.id, "data": entry.item.data, "argument": argument
            });
            (&reg.command_id, &entry.item.icon, Some(input.to_string()))
        } else {
            let argument = inline
                .or(request.argument.as_deref())
                .filter(|_| cmd.accepts_argument);
            (&cmd.id, &self.manifest.icon, argument.map(str::to_owned))
        };
        Ok(Effect::OpenView {
            plugin_id: self.id().into(),
            command_id: command_id.clone(),
            title: cmd.name.clone(),
            icon: icon.clone(),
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

fn load_icon(
    root: &Path,
    manifest: &PluginManifest,
) -> Result<Option<std::sync::Arc<str>>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::io::Read;
    let Some(name) = &manifest.icon_file else {
        return Ok(None);
    };
    if name != "icon.webp" {
        return Err("Expected iconFile to be icon.webp.".into());
    }
    let path = root.join(name);
    let invalid = "Expected icon.webp to be a static 128×128 WebP up to 24 KiB.";
    if !path
        .symlink_metadata()
        .is_ok_and(|info| info.is_file() && info.len() <= 24 * 1024)
    {
        return Err(invalid.into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(crate::error_message)?
        .take(24 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(crate::error_message)?;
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
    registry
        .config
        .read()
        .unwrap()
        .plugins
        .iter()
        .filter_map(|plugin| {
            Some(PluginArtwork {
                id: plugin.manifest.id.clone(),
                icon: plugin.manifest.icon.clone(),
                icon_webp: plugin.icon_webp.as_ref()?.to_string(),
            })
        })
        .collect()
}

pub fn load_plugin_dir(dir: &Path, source: PluginSource) -> Result<DynamicPlugin, String> {
    let root_dir =
        fs::canonicalize(dir).map_err(|err| format!("Could not access plugin directory: {err}"))?;
    let manifest_path = root_dir.join("manifest.json");
    let raw_manifest = fs::read_to_string(&manifest_path)
        .map_err(|err| format!("Missing or unreadable manifest.json: {err}"))?;
    let mut manifest: PluginManifest = serde_json::from_str(&raw_manifest)
        .map_err(|err| format!("Invalid manifest.json: {err}. Update the plugin or Beam."))?;

    if manifest.api_version != 1 {
        return Err(format!(
            "Unsupported plugin apiVersion {} (expected 1).",
            manifest.api_version
        ));
    }
    validate_network(&manifest)?;
    workspace::validate(&manifest)?;
    widgets::validate(&manifest)?;
    if let Some(x) = &manifest.transfer {
        if !manifest.tools
            || !manifest.permissions.contains(&PluginPermission::Storage)
            || !valid_slug(&x.format)
            || x.format.len() > 40
            || !matches!(x.direction.as_str(), "source" | "destination")
            || x.description.trim().is_empty()
            || x.description.chars().count() > 240
            || x.key.is_empty()
            || x.key.len() > 128
            || !x
                .key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b":_-".contains(&b))
        {
            return Err("Invalid transfer capability.".into());
        }
    }
    manifest.id = manifest.id.trim().to_owned();
    manifest.name = manifest.name.trim().to_owned();
    manifest.version = manifest.version.trim().to_owned();
    let mut seen = HashSet::new();
    if (!manifest.legacy_ids.is_empty() && manifest.previous_id.is_none())
        || manifest.previous_ids().any(|old| {
            !valid_slug(old)
                || old == manifest.id
                || old == AI_ID
                || RESERVED_IDS.contains(&old)
                || !seen.insert(old)
        })
    {
        return Err("Invalid previous plugin ID.".into());
    }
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
        if let Some(mode) = &cmd.capture {
            if cmd.accepts_argument
                || cmd.panel_id.is_some()
                || !manifest
                    .permissions
                    .contains(&PluginPermission::ScreenCapture)
                || (mode != "bar" && !capture::ACTIONS.contains(&mode.as_str()))
            {
                return Err("Invalid screen capture command.".into());
            }
        }
        cmd.full_id = crate::plugins::command_id(&manifest.id, &cmd.id);
        cmd.title = crate::core::title::Title::new(&cmd.name);
        cmd.search_text = format!(
            "{} {} {} {}",
            manifest.name,
            cmd.name,
            cmd.subtitle,
            cmd.keywords.join(" ")
        )
        .to_lowercase();
        CommandOptions::validate_alias(&cmd.alias)?;
        if !cmd.alias.is_empty() && !seen_aliases.insert(cmd.alias.to_ascii_lowercase()) {
            return Err(format!("Duplicate alias “{}”.", cmd.alias));
        }
        if let Some(panel) = &cmd.panel_id {
            if manifest.presentation.is_none() || !valid_slug(panel) {
                return Err(
                    "A panel command requires a valid panelId and detachable presentation.".into(),
                );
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
    if manifest
        .primary_command
        .as_ref()
        .is_some_and(|id| !seen_cmds.contains(id))
    {
        return Err("primaryCommand must reference a declared launcher command.".into());
    }
    if !manifest.alternate_names.is_empty() && manifest.primary_command.is_none() {
        return Err("Multiple commands require a primaryCommand to use alternateNames.".into());
    }
    let mut entry_names = vec![manifest.name.to_lowercase()];
    for name in &manifest.alternate_names {
        if name.trim().is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control)
        {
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
        if p.mode != "detachable"
            || w.layout != "tabs"
            || !seen_cmds.contains(&p.new_tab_command)
            || !seen_cmds.contains(&p.open_tab_command)
            || !(320..=w.width).contains(&w.min_width)
            || !(240..=w.height).contains(&w.min_height)
            || w.width > 4096
            || w.height > 4096
        {
            return Err("Invalid tabbed window presentation.".into());
        }
    }
    if manifest
        .subcommand_paths
        .as_ref()
        .is_some_and(|paths| paths.is_empty() || manifest.alias_group.is_none())
    {
        return Err("subcommandPaths requires an aliasGroup and at least one path.".into());
    }
    if let Some(group) = &mut manifest.alias_group {
        group.validate_manifest(
            &manifest.commands,
            manifest.subcommand_paths.take().unwrap_or_default(),
        )?;
    }
    if let Some(example) = &manifest.search_example {
        if example.preview.as_ref().is_some_and(|p| !p.valid()) {
            return Err("searchExample.preview.text must be 1–160 characters.".into());
        }
        let Some(command) = manifest
            .commands
            .iter()
            .find(|cmd| cmd.id == example.command_id)
        else {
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

    if let Some(settings) = &manifest.capture_settings {
        settings.validate(&manifest)?;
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

    if let Some(id) = &manifest.settings_view {
        if !valid_slug(id)
            || manifest.commands.iter().any(|c| &c.id == id)
            || manifest
                .settings_action
                .as_ref()
                .is_some_and(|a| &a.command_id == id)
        {
            return Err("Invalid settingsView command.".into());
        }
    }
    validate_registration(&manifest)?;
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
    if let Some(icon) = &icon_webp {
        icon.hash(&mut hasher);
    }
    raw_manifest.hash(&mut hasher);
    entry_meta.len().hash(&mut hasher);
    if let Ok(modified) = entry_meta.modified() {
        if let Ok(dur) = modified.duration_since(UNIX_EPOCH) {
            dur.as_nanos().hash(&mut hasher);
        }
    }
    let hash_worker = manifest.tools || !manifest.widgets.is_empty();
    let worker_digest = if hash_worker || manifest.workspace.is_some() {
        let digest = worker_digest(&fs::read(&entry_path).map_err(|e| e.to_string())?);
        // Keep existing workspace revisions stable across the desktop upgrade.
        if hash_worker {
            digest.hash(&mut hasher);
        }
        Some(digest)
    } else {
        None
    };
    let search_digest = if manifest.permissions.contains(&PluginPermission::LiveSearch) {
        let digest = search_identity(&fs::read(&entry_path).map_err(|e| e.to_string())?);
        digest.hash(&mut hasher);
        Some(digest)
    } else {
        None
    };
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
    let mut plugins = Vec::new();
    let mut errors = Vec::new();
    let mut load = |folder: String, dir: PathBuf, source: PluginSource| {
        let cached = changed.filter(|ids| !ids.contains(&folder)).and_then(|_| {
            previous
                .iter()
                .find(|p| p.source == source && p.manifest.id == folder)
        });
        match cached
            .cloned()
            .map(Ok)
            .unwrap_or_else(|| load_plugin_dir(&dir, source))
        {
            Ok(plugin) if plugin.manifest.id == folder => plugins.push(plugin),
            Ok(plugin) => errors.push(PluginLoadError {
                folder,
                message: format!(
                    "Rename this folder to match the plugin ID “{}”.",
                    plugin.manifest.id
                ),
            }),
            Err(message) => errors.push(PluginLoadError { folder, message }),
        }
    };

    // Beam AI is the only worker loaded from app resources.
    let ai = paths.builtin_dir.join(AI_ID);
    if !paths.builtin_dir.as_os_str().is_empty() && ai.is_dir() {
        load(AI_ID.into(), ai, PluginSource::Builtin);
    }
    if let Ok(entries) = fs::read_dir(&paths.user_dir) {
        for entry in entries.flatten() {
            let folder = entry.file_name().to_string_lossy().into_owned();
            if folder != AI_ID && !folder.starts_with('.') && entry.path().is_dir() {
                load(folder, entry.path(), PluginSource::User);
            }
        }
    }
    errors.sort_by(|a, b| a.folder.cmp(&b.folder));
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
