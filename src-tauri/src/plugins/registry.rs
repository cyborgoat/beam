use super::*;
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

#[derive(Default)]
pub(super) struct Config {
    pub(super) options: Options,
    pub(super) alias_groups: HashMap<String, dynamic::AliasGroup>,
    pub(super) revision: u32,
    pub(super) disabled: HashSet<String>,
    pub(super) items: dynamic::ItemSets,
    pub(super) live: HashSet<String>,
    pub(super) plugins: Arc<[DynamicPlugin]>,
    by_id: HashMap<String, usize>,
    pub(super) plugin_errors: Vec<PluginLoadError>,
}
impl Config {
    pub(super) fn load(db: &rusqlite::Connection, paths: &PluginPaths) -> rusqlite::Result<Self> {
        let (plugins, errors) = dynamic::discover_plugins(paths);
        Self::from_snapshot(db, plugins, errors)
    }

    pub(super) fn from_snapshot(
        db: &rusqlite::Connection,
        plugins: impl Into<Arc<[DynamicPlugin]>>,
        plugin_errors: Vec<PluginLoadError>,
    ) -> rusqlite::Result<Self> {
        let plugins = plugins.into();
        let alias_groups = dynamic::AliasGroup::load(db, &plugins)?;
        let mut options = Options::load(db, &plugins, &alias_groups)?;
        for plugin in plugins.iter() {
            if let Some(key) = plugin
                .manifest
                .network_profiles
                .as_ref()
                .and_then(|p| p.summary_preference.as_deref())
            {
                if let Some(field) = plugin.fields().into_iter().find(|field| field.key == key) {
                    options.load_summaries(db, plugin.id(), key, &field.value)?;
                }
            }
        }
        let mut disabled = db.prepare("SELECT id FROM disabled_plugins")?;
        let disabled = disabled
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let (items, live) = dynamic::load_search_state(db, &plugins)?;
        Ok(Self {
            disabled,
            items,
            live,
            options,
            alias_groups,
            revision: 0,
            by_id: plugins
                .iter()
                .enumerate()
                .map(|(i, p)| (p.id().to_owned(), i))
                .collect(),
            plugins,
            plugin_errors,
        })
    }
    pub(super) fn plugin(&self, id: &str) -> Option<&DynamicPlugin> {
        self.by_id.get(id).map(|&index| &self.plugins[index])
    }

    fn favorite(&self, plugin_id: &str, key: &str) -> Option<CommandRow> {
        if plugin_id == Core.id() {
            return settings_search::favorite(key, self);
        }
        self.enabled_plugin(plugin_id)?.favorite(key, self)
    }

    pub(super) fn enabled(&self, plugin: &DynamicPlugin) -> bool {
        !self.disabled.contains(plugin.id())
    }

    pub(super) fn enabled_plugin(&self, id: &str) -> Option<&DynamicPlugin> {
        self.plugin(id).filter(|p| self.enabled(p))
    }

    pub(super) fn session(&self, id: &str, revision: u32) -> Option<&DynamicPlugin> {
        self.enabled_plugin(id)
            .filter(|p| p.fingerprint == revision)
    }
}

#[derive(Clone, Serialize, Type)]
pub struct PluginNotification {
    pub id: String,
    pub kind: String,
    pub revision: u32,
}

pub struct Registry {
    pub(super) paths: PluginPaths,
    pub(super) config: RwLock<Config>,
}
impl Registry {
    #[cfg(test)]
    pub fn new(db: &Database) -> rusqlite::Result<Self> {
        Self::with_paths(
            db,
            PluginPaths {
                builtin_dir: Default::default(),
                user_dir: Default::default(),
                data_dir: Default::default(),
            },
        )
    }

    pub fn with_paths(db: &Database, paths: PluginPaths) -> rusqlite::Result<Self> {
        dynamic::recover_operations(db, &paths)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;
        let registry = Self {
            config: RwLock::new(Config::load(&db.0, &paths)?),
            paths,
        };
        registry.check_discovery(&db.0, &mut registry.config.write().unwrap(), &[])?;
        Ok(registry)
    }

    pub(super) fn notify(&self, app: &AppHandle, id: &str, kind: &str) {
        let config = self.config.read().unwrap();
        let kind = if config.disabled.contains(id) && kind == "preferences" {
            "disabled"
        } else {
            kind
        };
        dynamic::widgets::sync(app);
        let _ = app.emit(
            "beam://plugins-changed",
            PluginNotification {
                id: id.to_owned(),
                kind: kind.to_owned(),
                revision: config.revision,
            },
        );
    }

    pub fn paths(&self) -> &PluginPaths {
        &self.paths
    }

    pub fn is_plugin_installed(&self, plugin_id: &str) -> bool {
        self.config.read().unwrap().plugin(plugin_id).is_some()
    }

    #[cfg(test)]
    pub fn reload_plugins(&self, db: &Database) -> Result<PluginSettings, String> {
        let mut next = Config::load(&db.0, &self.paths).map_err(crate::error_message)?;
        let mut config = self.config.write().unwrap();
        self.check_discovery(&db.0, &mut next, &config.plugins)
            .map_err(crate::error_message)?;
        let settings = self.settings(&next);
        next.revision = config.revision.wrapping_add(1);
        *config = next;
        Ok(settings)
    }

    pub(crate) fn can_pin(&self, id: &str) -> bool {
        let Some((plugin, key)) = split_command_id(id) else {
            return false;
        };
        let config = self.config.read().unwrap();
        config.favorite(plugin, key).is_some()
            || config.live.contains(plugin)
                && config.enabled_plugin(plugin).is_some()
                && config
                    .items
                    .get(plugin)
                    .into_iter()
                    .flatten()
                    .any(|i| i.enabled && i.id == key)
    }

    pub(crate) fn favorites(
        &self,
        pins: &[String],
        items: Vec<crate::core::search::SearchItem>,
    ) -> SearchCandidates {
        // One consistent snapshot, including renamed commands and widget controls.
        let config = self.config.read().unwrap();
        let commands = pins
            .iter()
            .filter_map(|id| {
                let (plugin, key) = split_command_id(id)?;
                config.favorite(plugin, key)
            })
            .collect();
        SearchCandidates {
            indexed: SearchResponse { query_id: 0, items },
            commands,
        }
    }

    pub(crate) fn search(
        &self,
        query: &str,
        scope: SearchScope,
        indexed: SearchResponse,
    ) -> SearchCandidates {
        let config = self.config.read().unwrap();
        let mut commands = Vec::new();
        if !query.is_empty() {
            Core.search(query, scope, &config, &mut commands);
            for plugin in config.plugins.iter() {
                if config.enabled(plugin) {
                    plugin.search(query, scope, &config, &mut commands);
                }
            }
        }
        // Keep plugin entries ahead of ordinary commands before applying the result cap.
        commands.sort_by_key(|row| {
            (
                !row.exact,
                row.alias_hint.is_none(),
                row.plugin_match != Some(PluginMatch::Entry),
                std::cmp::Reverse(row.match_tier),
            )
        });
        SearchCandidates { indexed, commands }
    }
    pub(super) fn resolve(&self, request: &Invocation) -> Result<Effect, String> {
        let config = self.config.read().unwrap();
        if request.query.trim().is_empty() || request.query.chars().count() > 256 {
            return Err("Invalid query".into());
        }
        let (plugin, key) = split_command_id(&request.id).ok_or(STALE_COMMAND)?;
        if request.action != "run" {
            return Err(STALE_COMMAND.into());
        }
        let module: &dyn Plugin = if plugin == Core.id() {
            &Core
        } else {
            config.enabled_plugin(plugin).ok_or(STALE_COMMAND)?
        };
        module.resolve(key, &config, request)
    }

    fn module_info(module: &DynamicPlugin, config: &Config) -> ModuleInfo {
        let manifest = &module.manifest;
        ModuleInfo {
            widgets: manifest.widgets.clone(),
            keywords: manifest
                .commands
                .iter()
                .flat_map(|c| c.keywords.iter().chain([&c.subtitle]).cloned())
                .filter(|term| !term.is_empty())
                .collect(),
            network_domains: module.network_targets(config),
            settings_view: manifest.settings_view.clone(),
            live_access: config.live.contains(module.id()),
            dynamic_commands: config
                .items
                .get(module.id())
                .into_iter()
                .flatten()
                .map(|item| item.command(module.id()))
                .collect(),
            settings_action: manifest.settings_action.clone(),
            oauth: manifest.oauth.clone(),
            plugin_revision: module.fingerprint,
            search_example: module.search_example(config),
            alias_group: config.alias_groups.get(module.id()).cloned(),
            id: module.id().into(),
            name: module.name().into(),
            enabled: config.enabled(module),
            icon: module.icon().into(),
            description: manifest.description.clone(),
            source: module.source,
            version: manifest.version.clone(),
            permissions: manifest
                .permissions
                .iter()
                .map(|p| p.as_str().to_owned())
                .collect(),
            fields: config
                .options
                .profile_field(module.id(), manifest.network_profiles.as_ref())
                .into_iter()
                .chain(module.fields().into_iter().map(|mut field| {
                    field.value = config.options.get(module.id(), &field.key).to_owned();
                    field
                }))
                .collect(),
            commands: module
                .commands()
                .into_iter()
                .map(|mut command| {
                    command.options = config
                        .options
                        .commands
                        .get(&command.id)
                        .cloned()
                        .unwrap_or(command.options);
                    command
                })
                .collect(),
        }
    }
    pub(super) fn settings(&self, config: &Config) -> PluginSettings {
        PluginSettings {
            modules: config
                .plugins
                .iter()
                .map(|plugin| Self::module_info(plugin, config))
                .collect(),
            plugin_errors: config.plugin_errors.clone(),
            plugins_dir: self.paths.user_dir.to_string_lossy().into_owned(),
        }
    }
}
