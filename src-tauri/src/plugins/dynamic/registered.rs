//! Saved entries share the launcher command index. The payload is opaque to Beam.
use super::*;
use crate::plugins::{apply_change, Options, PluginChange};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Registration {
    pub command_id: String,
    #[serde(default)]
    initial: Vec<DynamicItem>,
    match_names: Option<String>,
    match_keywords: Option<String>,
    fuzzy: Option<String>,
    show_subtitle: Option<String>,
    show_icons: Option<String>,
    prompt: Option<String>,
    inline_arguments: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DynamicItem {
    pub(in crate::plugins) id: String,
    name: String,
    alias: String,
    pub(in crate::plugins) enabled: bool,
    pub(super) icon: String,
    pub(super) data: String,
    #[serde(default)]
    subtitle: String,
    #[serde(default)]
    keywords: Vec<String>,
    pub(super) argument_prompt: Option<String>,
    #[serde(default)]
    accepts_argument: bool,
    version: u32,
}

impl DynamicItem {
    pub(in crate::plugins) fn rename_alias(&self, alias: &str) -> ItemChange {
        let mut next = self.clone();
        next.alias = alias.trim().to_ascii_lowercase();
        ItemChange::Save(next)
    }

    fn validate(&self, manifest: &PluginManifest) -> Result<(), String> {
        if self.id.is_empty()
            || self.id.len() > 40
            || !self
                .id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-_".contains(&b))
            || manifest.commands.iter().any(|c| c.id == self.id)
            || manifest
                .registered_commands
                .as_ref()
                .is_some_and(|r| r.command_id == self.id)
            || manifest.settings_view.as_ref() == Some(&self.id)
            || manifest
                .settings_action
                .as_ref()
                .is_some_and(|a| a.command_id == self.id)
            || self.subtitle.len() > 2048
            || self.keywords.len() > 32
            || self.keywords.iter().any(|s| s.is_empty() || s.len() > 256)
            || self
                .argument_prompt
                .as_ref()
                .is_some_and(|p| p.trim().is_empty() || p.chars().count() > 80)
            || self.name.trim().is_empty()
            || self.name.chars().count() > 100
            || self.data.len() > 65536
            || self.icon.len() > 699059
        {
            return Err("Invalid search item.".into());
        }
        CommandOptions::validate_alias(&self.alias)
    }
}

pub(super) fn validate_registration(manifest: &PluginManifest) -> Result<(), String> {
    let Some(reg) = &manifest.registered_commands else {
        return Ok(());
    };
    if !manifest.permissions.contains(&PluginPermission::Storage)
        || !valid_slug(&reg.command_id)
        || manifest.commands.iter().any(|c| c.id == reg.command_id)
        || manifest.settings_view.as_ref() == Some(&reg.command_id)
        || manifest
            .settings_action
            .as_ref()
            .is_some_and(|a| a.command_id == reg.command_id)
        || reg.initial.len() > 32
    {
        return Err("Registered commands require storage and a unique handler ID.".into());
    }
    for key in [
        &reg.match_names,
        &reg.match_keywords,
        &reg.fuzzy,
        &reg.show_subtitle,
        &reg.show_icons,
        &reg.prompt,
        &reg.inline_arguments,
    ]
    .into_iter()
    .flatten()
    {
        if !manifest
            .preferences
            .iter()
            .any(|field| field.key == *key && field.field_type == "toggle")
        {
            return Err(format!("Unknown command toggle: {key}"));
        }
    }
    let mut ids = HashSet::new();
    let mut aliases: HashSet<_> = manifest
        .commands
        .iter()
        .map(|c| c.alias.to_ascii_lowercase())
        .collect();
    if let Some(group) = &manifest.alias_group {
        aliases.insert(group.alias.to_ascii_lowercase());
    }
    for item in &reg.initial {
        item.validate(manifest)?;
        if item.version != 0
            || !ids.insert(&item.id)
            || !valid_slug(&item.icon)
            || (!item.alias.is_empty() && !aliases.insert(item.alias.to_ascii_lowercase()))
        {
            return Err("Invalid or duplicate initial search item.".into());
        }
    }
    Ok(())
}

pub(crate) type ItemSets = HashMap<String, BTreeMap<String, RegisteredCommand>>;

pub(crate) struct RegisteredCommand {
    pub(in crate::plugins) item: DynamicItem,
    pub(super) spec: PluginCommandSpec,
    pub(super) options: CommandOptions,
    pub(super) show_icon: bool,
    pub(super) match_names: bool,
    pub(super) fuzzy: bool,
    pub(super) prompt: bool,
}

impl RegisteredCommand {
    pub(in crate::plugins) fn setting(&self) -> CommandSetting {
        CommandSetting {
            id: self.spec.full_id.clone(),
            name: self.spec.name.clone(),
            options: self.options.clone(),
            grouped: false,
        }
    }
}

impl Registration {
    fn index(
        &self,
        plugin: &DynamicPlugin,
        options: &Options,
        item: DynamicItem,
    ) -> RegisteredCommand {
        let on = |key: &Option<String>| {
            key.as_ref()
                .is_none_or(|key| options.get(plugin.id(), key) == "true")
        };
        let match_names = on(&self.match_names);
        let mut terms = Vec::new();
        if match_names {
            terms.push(item.name.as_str());
        }
        if on(&self.match_keywords) {
            terms.extend(item.keywords.iter().map(String::as_str));
        }
        let spec = PluginCommandSpec {
            capture: None,
            id: item.id.clone(),
            name: item.name.clone(),
            title: crate::core::title::Title::new(&item.name),
            search_text: terms.join(" ").to_lowercase(),
            full_id: crate::plugins::command_id(plugin.id(), &item.id),
            subtitle: if on(&self.show_subtitle) {
                item.subtitle.clone()
            } else {
                String::new()
            },
            accepts_argument: on(&self.inline_arguments)
                && (item.argument_prompt.is_some() || item.accepts_argument),
            label: "Open".into(),
            alias: item.alias.clone(),
            keywords: vec![],
            panel_id: None,
        };
        RegisteredCommand {
            options: CommandOptions {
                alias: item.alias.clone(),
                enabled: item.enabled,
            },
            spec,
            item,
            match_names,
            show_icon: on(&self.show_icons),
            fuzzy: on(&self.fuzzy),
            prompt: on(&self.prompt),
        }
    }
}

pub(crate) fn load_items(
    db: &Connection,
    plugins: &[DynamicPlugin],
    options: &Options,
) -> rusqlite::Result<ItemSets> {
    let mut sets = HashMap::new();
    for p in plugins {
        let Some(reg) = &p.manifest.registered_commands else {
            continue;
        };
        let items = if db.query_row(
            "SELECT EXISTS(SELECT 1 FROM plugin_item_sets WHERE plugin=?1)",
            [p.id()],
            |r| r.get::<_, bool>(0),
        )? {
            let mut stmt =
                db.prepare("SELECT value FROM plugin_items WHERE plugin=?1 ORDER BY id")?;
            let rows = stmt.query_map([p.id()], |r| {
                let raw: String = r.get(0)?;
                serde_json::from_str(&raw).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        0,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        } else {
            reg.initial.clone()
        };
        let commands = items
            .into_iter()
            .filter(|item| item.validate(&p.manifest).is_ok())
            .map(|item| (item.id.clone(), reg.index(p, options, item)))
            .collect();
        sets.insert(p.id().to_owned(), commands);
    }
    Ok(sets)
}

#[derive(Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum ItemChange {
    Save(DynamicItem),
    Remove(DynamicItem),
}

pub(in crate::plugins) fn update_items(
    db: &Connection,
    config: &Config,
    id: &str,
    change: ItemChange,
) -> Result<(), String> {
    let plugin = config.plugin(id).ok_or("Missing plugin.")?;
    let items = config
        .items
        .get(id)
        .ok_or("Missing search item permissions.")?;
    let save = matches!(change, ItemChange::Save(_));
    let mut item = match change {
        ItemChange::Save(i) | ItemChange::Remove(i) => i,
    };
    item.validate(&plugin.manifest)?;
    let old = items.get(&item.id).map(|entry| &entry.item);
    if old.map_or(!save || item.version != 0, |i| i.version != item.version) {
        return Err("Item changed. Reopen settings.".into());
    }
    let put = |i: &DynamicItem| {
        db.execute(
            "INSERT OR REPLACE INTO plugin_items VALUES (?1,?2,?3)",
            params![id, i.id, serde_json::to_string(i).unwrap()],
        )
        .map_err(crate::error_message)
    };
    if db
        .execute("INSERT OR IGNORE INTO plugin_item_sets VALUES(?1)", [id])
        .map_err(crate::error_message)?
        > 0
    {
        for starter in items.values() {
            put(&starter.item)?;
        }
    }
    if save {
        if let Some(raw) = item.icon.strip_prefix("upload:") {
            let bytes = STANDARD.decode(raw).map_err(|_| "Invalid icon")?;
            item.icon = format!(
                "upload:{}",
                STANDARD.encode(crate::plugins::image_resource::normalize_icon(&bytes)?)
            );
        } else if !valid_slug(&item.icon) {
            return Err("Invalid icon.".into());
        }
        item.version = item.version.checked_add(1).ok_or("Invalid revision.")?;
        put(&item)?;
    } else {
        db.execute(
            "DELETE FROM plugin_items WHERE plugin=?1 AND id=?2",
            params![id, item.id],
        )
        .map_err(crate::error_message)?;
        db.execute(
            "DELETE FROM favorites WHERE id=?1",
            [crate::plugins::command_id(id, &item.id)],
        )
        .map_err(crate::error_message)?;
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn plugin_search_items(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    change: String,
) -> Result<Vec<DynamicItem>, String> {
    let registry = app.state::<Registry>();
    let index = app.state::<Index>();
    let mut db = index.db.lock().unwrap();
    require_plugin_permission(&registry, &plugin_id, session, PluginPermission::Storage)?;
    if !change.is_empty() {
        let change = serde_json::from_str(&change).map_err(crate::error_message)?;
        apply_change(
            &registry,
            &mut db,
            PluginChange::Items {
                id: plugin_id.clone(),
                change,
            },
        )?;
        registry.notify(&app, &plugin_id, "preferences");
    }
    let config = registry.config.read().unwrap();
    let entries = config
        .items
        .get(&plugin_id)
        .ok_or("Plugin does not register commands.")?;
    Ok(entries.values().map(|entry| entry.item.clone()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{core::search::SearchResponse, db::Database};

    #[test]
    fn saved_commands_match_prompt_and_pin_without_live_access() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let root = paths.user_dir.join("fixture");
        fs::create_dir_all(root.join("dist")).unwrap();
        fs::write(root.join("dist/index.js"), "// fixture").unwrap();
        fs::write(root.join("manifest.json"), r#"{
          "apiVersion":1,"id":"fixture","name":"Records","version":"1","entry":"dist/index.js",
          "commands":[{"id":"manage","name":"Manage Records","alias":"edit"}],
          "permissions":["storage"],
          "preferences":[{"group":"Search","key":"tags","label":"Include tags","type":"toggle","default":"false"}],
          "registeredCommands":{"commandId":"invoke","matchKeywords":"tags","initial":[
            {"id":"a","name":"Find Articles","alias":"find","enabled":true,"version":0,
             "icon":"book","data":"private payload","keywords":["periodical"],"argumentPrompt":"Topic"}
          ]}
        }"#).unwrap();
        let mut db = Database::open(&dir.path().join("test.sqlite")).unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        let id = crate::plugins::command_id("fixture", "a");
        let search = |query: &str| {
            registry
                .search(
                    query,
                    SearchScope::All,
                    SearchResponse {
                        query_id: 1,
                        items: vec![],
                    },
                )
                .commands
                .into_iter()
                .find(|row| row.id == id)
        };
        let invoke = |row: CommandRow, query: &str, arg: Option<&str>| Invocation {
            id: row.id,
            query: query.into(),
            action: "run".into(),
            scope: SearchScope::All,
            version: row.version,
            registration: row.registration,
            argument: arg.map(str::to_owned),
        };
        let run = |request: &Invocation| {
            let Effect::OpenView {
                command_id,
                argument: Some(input),
                ..
            } = registry.resolve(request).unwrap()
            else {
                panic!("expected command activation")
            };
            assert_eq!(command_id, "invoke");
            serde_json::from_str::<serde_json::Value>(&input).unwrap()
        };
        assert!(registry.config.read().unwrap().live.is_empty());
        assert!(search("periodical").is_none());
        assert!(registry.can_pin(&id));
        let pins = [id.clone()];
        db.0.execute("INSERT INTO favorites(id) VALUES(?1)", [&id])
            .unwrap();
        let pin = registry.favorites(&pins, vec![]).commands.pop().unwrap();
        assert!(
            matches!(registry.resolve(&invoke(pin, "Find Articles", None)), Ok(Effect::Prompt(s)) if s == "Topic")
        );
        let row = search("find A&B").unwrap();
        assert!(row.exact);
        assert!(!serde_json::to_string(&row)
            .unwrap()
            .contains("private payload"));
        let request = invoke(row, "find A&B", None);
        assert_eq!(
            run(&request),
            serde_json::json!({"id":"a","data":"private payload","argument":"A&B"})
        );
        assert_eq!(
            run(&invoke(
                search("articles").unwrap(),
                "articles",
                Some("science")
            ))["argument"],
            "science"
        );

        let change_alias = |alias: &str| PluginChange::Command {
            id: id.clone(),
            options: CommandOptions {
                alias: alias.into(),
                enabled: true,
            },
        };
        assert!(apply_change(&registry, &mut db, change_alias("edit")).is_err());
        apply_change(&registry, &mut db, change_alias("read")).unwrap();
        assert!(registry.resolve(&request).is_err());
        assert!(search("find A&B").is_none());
        assert!(search("read A&B").unwrap().exact);
        apply_change(
            &registry,
            &mut db,
            PluginChange::Set {
                id: "fixture".into(),
                profile_id: None,
                key: "tags".into(),
                value: "true".into(),
            },
        )
        .unwrap();
        assert!(search("periodical").is_some());

        let saved = || {
            registry.config.read().unwrap().items["fixture"]["a"]
                .item
                .clone()
        };
        let change = |change| PluginChange::Items {
            id: "fixture".into(),
            change,
        };
        let mut disabled = saved();
        disabled.enabled = false;
        apply_change(&registry, &mut db, change(ItemChange::Save(disabled))).unwrap();
        assert!(search("read").is_none());
        assert!(registry.favorites(&pins, vec![]).commands.is_empty());
        apply_change(&registry, &mut db, change(ItemChange::Remove(saved()))).unwrap();
        assert!(!registry.can_pin(&id));
        assert_eq!(
            db.0.query_row("SELECT count(*) FROM favorites", [], |r| r.get::<_, i32>(0))
                .unwrap(),
            0
        );
    }
}
