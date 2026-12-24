use super::*;
#[derive(Default)]
pub(super) struct Config {
    pub(super) options: Options,
    pub(super) alias_groups: std::collections::HashMap<String, dynamic::AliasGroup>,
    pub(super) revision: u32,
    pub(super) disabled: Vec<String>,
    pub(super) links: Vec<Quicklink>,
    pub(super) link_search: Vec<quicklinks::LinkSearch>,
    pub(super) plugins: Vec<DynamicPlugin>,
    pub(super) plugin_errors: Vec<PluginLoadError>,
}
impl Config {
    pub(super) fn load(
        db: &rusqlite::Connection,
        modules: &[Box<dyn Plugin>],
        paths: &PluginPaths,
    ) -> rusqlite::Result<Self> {
        let (plugins, errors) = dynamic::discover_plugins(paths);
        Self::from_snapshot(db, modules, plugins, errors)
    }

    pub(super) fn from_snapshot(
        db: &rusqlite::Connection,
        modules: &[Box<dyn Plugin>],
        mut plugins: Vec<DynamicPlugin>,
        plugin_errors: Vec<PluginLoadError>,
    ) -> rusqlite::Result<Self> {
        let mut uninstalled = db.prepare("SELECT id FROM uninstalled_plugins")?;
        let uninstalled: std::collections::HashSet<String> = uninstalled
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        plugins.retain(|plugin| plugin.source == PluginSource::Builtin || !uninstalled.contains(&plugin.manifest.id));
        let all_plugins: Vec<&dyn Plugin> = modules
            .iter()
            .map(|m| m.as_ref())
            .chain(plugins.iter().map(|p| p as &dyn Plugin))
            .collect();
        let alias_groups = dynamic::AliasGroup::load(db, &plugins)?;
        let mut options = Options::load(db, all_plugins, &alias_groups)?;
        for plugin in &plugins {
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
        let mut links = db.prepare(
            "SELECT q.id,name,url,version,COALESCE(d.icon,'link'),COALESCE(d.prompt,'') FROM quicklinks q LEFT JOIN quicklink_details d USING(id) ORDER BY name COLLATE NOCASE,id",
        )?;
        let disabled = disabled
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let links: Vec<Quicklink> = links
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
            link_search: links.iter().map(quicklinks::LinkSearch::new).collect(),
            links,
            options,
            alias_groups,
            revision: 0,
            plugins,
            plugin_errors,
        })
    }
    pub(super) fn enabled(&self, module: &dyn Plugin) -> bool {
        !module.optional() || !self.disabled.iter().any(|id| id == module.id())
    }
}

#[derive(Clone, Serialize, Type)]
pub struct PluginNotification {
    pub id: String,
    pub kind: String,
    pub revision: u32,
}

pub struct Registry {
    pub(super) modules: Vec<Box<dyn Plugin>>,
    pub(super) paths: PluginPaths,
    pub(super) config: RwLock<Config>,
}
impl Registry {
    #[cfg(test)]
    pub fn new(db: &Database) -> rusqlite::Result<Self> {
        Self::with_paths(
            db,
            PluginPaths {
                bundled_dir: std::path::PathBuf::new(),
                user_dir: std::path::PathBuf::new(),
                data_dir: std::path::PathBuf::new(),
            },
        )
    }

    pub fn with_paths(db: &Database, paths: PluginPaths) -> rusqlite::Result<Self> {
        dynamic::recover_operations(db, &paths)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(error.into()))?;
        let modules: Vec<Box<dyn Plugin>> = vec![
            Box::new(calculator::Calculator),
            Box::new(Core),
            Box::new(Quicklinks),
        ];
        let registry = Self {
            config: RwLock::new(Config::load(&db.0, &modules, &paths)?),
            paths,
            modules,
        };
        registry.check_discovery(&db.0, &mut registry.config.write().unwrap(), &[])?;
        Ok(registry)
    }

    pub(crate) fn seed_quicklink(&self, db: &mut Database) -> Result<(), String> {
        // AUTOINCREMENT keeps the sequence even when the user deletes the last link.
        let used: bool =
            db.0.query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='quicklinks' AND seq > 0)",
                [],
                |row| row.get(0),
            )
            .map_err(crate::error_message)?;
        if used {
            return Ok(());
        }
        {
            let config = self.config.read().unwrap();
            if !config.enabled(&Quicklinks)
                || !config.links.is_empty()
                || self.settings(&config).alias_owners()?.contains_key("wiki")
            {
                return Ok(());
            }
        }
        let link = Quicklink::wikipedia();
        apply_change(self, db, PluginChange::Save { link })?;
        Ok(())
    }

    pub(super) fn notify(&self, app: &AppHandle, id: &str, kind: &str) {
        let config = self.config.read().unwrap();
        let kind = if config.disabled.iter().any(|item| item == id) && kind == "preferences" {
            "disabled"
        } else {
            kind
        };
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
        self.config
            .read()
            .unwrap()
            .plugins
            .iter()
            .any(|plugin| plugin.manifest.id == plugin_id)
    }

    #[cfg(test)]
    pub fn reload_plugins(&self, db: &Database) -> Result<PluginSettings, String> {
        let mut next =
            Config::load(&db.0, &self.modules, &self.paths).map_err(crate::error_message)?;
        let mut config = self.config.write().unwrap();
        self.check_discovery(&db.0, &mut next, &config.plugins).map_err(crate::error_message)?;
        let settings = self.settings(&next);
        next.revision = config.revision.wrapping_add(1);
        *config = next;
        Ok(settings)
    }

    pub(crate) fn favorites(
        &self,
        pins: Vec<(String, String)>,
        items: Vec<crate::core::search::SearchItem>,
    ) -> SearchCandidates {
        let mut commands = Vec::new();
        for (id, saved_name) in pins {
            // Plugin updates can rename a command while preserving its stable ID.
            // Search by the current title so normal availability checks still apply.
            let name = id
                .strip_prefix("beam.")
                .and_then(|key| key.split_once('/'))
                .and_then(|(plugin_id, command_id)| {
                    let config = self.config.read().unwrap();
                    let plugin = config.plugins.iter().find(|p| p.id() == plugin_id)?;
                    let command = plugin.manifest.commands.iter().find(|c| c.id == command_id)?;
                    Some(command.name.clone())
                })
                .or_else(|| settings_search::title(&id).map(str::to_owned))
                .unwrap_or(saved_name);
            let results = self.search(
                &name,
                SearchScope::All,
                SearchResponse {
                    query_id: 0,
                    items: vec![],
                },
            );
            if let Some(mut row) = results
                .commands
                .into_iter()
                .find(|r| r.id == id && r.kind == RowKind::Command && r.name == name)
            {
                row.exact = false;
                commands.push(row);
            }
        }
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
            for module in &self.modules {
                if config.enabled(module.as_ref()) {
                    module.search(query, scope, &config, &mut commands)
                }
            }
            for plugin in &config.plugins {
                if config.enabled(plugin) {
                    plugin.search(query, scope, &config, &mut commands);
                }
            }
        }
        // Keep plugin entries ahead of ordinary commands before applying the result cap.
        commands.sort_by_key(|row| (
            !row.exact,
            row.alias_hint.is_none(),
            row.plugin_match != Some(PluginMatch::Entry),
            std::cmp::Reverse(row.match_tier),
        ));
        SearchCandidates { indexed, commands }
    }
    pub(super) fn resolve(&self, request: &Invocation) -> Result<Effect, String> {
        let config = self.config.read().unwrap();
        let stale = "Command changed or unavailable. Reopen it to try again.";
        if request.query.trim().is_empty() || request.query.chars().count() > 256 {
            return Err("Invalid query".into());
        }
        let module: &dyn Plugin = self
            .modules
            .iter()
            .map(|m| m.as_ref())
            .chain(config.plugins.iter().map(|p| p as &dyn Plugin))
            .find(|m| request.id.starts_with(&format!("beam.{}/", m.id())) && config.enabled(*m))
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
    pub(super) fn module_info(
        module: &dyn Plugin,
        config: &Config,
        source: PluginSource,
        version: Option<String>,
        overriding_bundled: bool,
        permissions: Vec<String>,
    ) -> ModuleInfo {
        let plugin = config.plugins.iter().find(|p| p.id() == module.id());
        ModuleInfo {
            network_domains: plugin
                .map(|p| p.network_targets(config))
                .unwrap_or_default(),
            settings_action: plugin.and_then(|p| p.manifest.settings_action.clone()),
            oauth: plugin.and_then(|p| p.manifest.oauth.clone()),
            plugin_revision: plugin.map_or(0, |p| p.fingerprint),
            search_example: module.search_example(config),
            alias_group: config.alias_groups.get(module.id()).cloned(),
            id: module.id().into(),
            name: module.name().into(),
            enabled: config.enabled(module),
            icon: module.icon().into(),
            description: module.description().into(),
            source,
            version,
            overriding_bundled,
            permissions,
            fields: config
                .options
                .profile_field(
                    module.id(),
                    plugin.and_then(|p| p.manifest.network_profiles.as_ref()),
                )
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
        let mut modules: Vec<ModuleInfo> = self
            .modules
            .iter()
            .filter(|m| m.optional())
            .map(|m| {
                Self::module_info(
                    m.as_ref(),
                    config,
                    PluginSource::Builtin,
                    None,
                    false,
                    Vec::new(),
                )
            })
            .collect();
        for plugin in &config.plugins {
            modules.push(Self::module_info(
                plugin,
                config,
                plugin.source,
                Some(plugin.manifest.version.clone()),
                plugin.overriding_bundled,
                plugin
                    .manifest
                    .permissions
                    .iter()
                    .map(|p| p.as_str().to_owned())
                    .collect(),
            ));
        }
        PluginSettings {
            modules,
            links: config.links.clone(),
            plugin_errors: config.plugin_errors.clone(),
            plugins_dir: self.paths.user_dir.to_string_lossy().into_owned(),
        }
    }
}

#[test]
fn wikipedia_starter_runs_once_and_respects_aliases_and_deletion() {
    let mut db = Database::open(std::path::Path::new(":memory:")).unwrap();
    let registry = Registry::new(&db).unwrap();
    registry.seed_quicklink(&mut db).unwrap();
    registry.seed_quicklink(&mut db).unwrap();
    assert_eq!(registry.config.read().unwrap().links.len(), 1);
    let result = registry
        .resolve(&Invocation {
            id: "beam.quicklinks/1".into(),
            query: "wiki lunar eclipse".into(),
            scope: SearchScope::All,
            action: "run".into(),
            version: 1,
            argument: None,
        })
        .unwrap();
    assert!(
        matches!(result, Effect::Url(url) if url == "https://en.wikipedia.org/w/index.php?search=lunar%20eclipse")
    );
    apply_change(
        &registry,
        &mut db,
        PluginChange::Delete { id: 1, version: 1 },
    )
    .unwrap();
    let reopened = Registry::new(&db).unwrap();
    reopened.seed_quicklink(&mut db).unwrap();
    assert!(reopened.config.read().unwrap().links.is_empty());
    for _ in 0..2 {
        let settings = apply_change(
            &reopened,
            &mut db,
            PluginChange::Reset {
                id: "quicklinks".into(),
            },
        )
        .unwrap();
        assert_eq!(settings.links.len(), 1);
        assert_eq!(settings.links[0].options.alias, "wiki");
        assert!(settings.links[0].options.enabled);
    }

    let mut db = Database::open(std::path::Path::new(":memory:")).unwrap();
    let registry = Registry::new(&db).unwrap();
    let command = registry
        .settings(&registry.config.read().unwrap())
        .modules
        .into_iter()
        .flat_map(|m| m.commands)
        .next()
        .unwrap();
    apply_change(
        &registry,
        &mut db,
        PluginChange::Command {
            id: command.id,
            options: CommandOptions {
                alias: "wiki".into(),
                enabled: true,
            },
        },
    )
    .unwrap();
    registry.seed_quicklink(&mut db).unwrap();
    assert!(registry.config.read().unwrap().links.is_empty());
}
