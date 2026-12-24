use super::*;
use crate::plugins::{apply_change, Outcome, PluginChange};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};

pub(super) fn search_identity(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[derive(Clone, Serialize, Deserialize, Debug, Type)]
#[serde(deny_unknown_fields)]
pub struct DynamicItem {
    id: String,
    name: String,
    alias: String,
    enabled: bool,
    icon: String,
    data: String,
    version: u32,
}

impl DynamicItem {
    pub(crate) fn command(&self, plugin: &str) -> CommandSetting {
        CommandSetting {
            id: format!("beam.{plugin}/{}", self.id),
            name: self.name.clone(),
            options: CommandOptions {
                alias: self.alias.clone(),
                enabled: self.enabled,
            },
        }
    }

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

pub(super) fn validate_search_manifest(manifest: &PluginManifest) -> Result<(), String> {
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
    if manifest.initial_items.is_empty() {
        return Ok(());
    }
    if manifest.initial_items.len() > 32
        || !manifest.permissions.contains(&PluginPermission::Storage)
        || !manifest.permissions.contains(&PluginPermission::LiveSearch)
    {
        return Err("Initial items require storage and live search.".into());
    }
    let mut ids = HashSet::new();
    let mut aliases: HashSet<_> = manifest
        .commands
        .iter()
        .map(|c| c.alias.to_ascii_lowercase())
        .collect();
    for item in &manifest.initial_items {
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

pub(crate) type ItemSets = HashMap<String, Vec<DynamicItem>>;

pub(crate) fn load_search_state(
    db: &Connection,
    plugins: &[DynamicPlugin],
) -> rusqlite::Result<(ItemSets, HashSet<String>)> {
    let mut sets = HashMap::new();
    let mut granted = HashSet::new();
    for p in plugins {
        let Some(digest) = &p.search_digest else {
            continue;
        };
        if db.query_row(
            "SELECT EXISTS(SELECT 1 FROM plugin_search_access WHERE plugin=?1 AND digest=?2)",
            params![p.id(), digest],
            |r| r.get::<_, bool>(0),
        )? {
            granted.insert(p.id().to_owned());
        }
        if !p.has_permission(PluginPermission::Storage) {
            continue;
        }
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
            p.manifest.initial_items.clone()
        };
        sets.insert(p.id().to_owned(), items);
    }
    Ok((sets, granted))
}

pub(crate) fn set_live_access(
    db: &Connection,
    p: &DynamicPlugin,
    enabled: bool,
) -> Result<(), String> {
    let digest = p
        .search_digest
        .as_deref()
        .ok_or("Missing search:live permission.")?;
    db.execute(
        "INSERT OR REPLACE INTO plugin_search_access VALUES (?1,?2)",
        params![p.id(), if enabled { digest } else { "" }],
    )
    .map_err(crate::error_message)?;
    Ok(())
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
    let plugin = config
        .plugins
        .iter()
        .find(|p| p.id() == id)
        .ok_or("Missing plugin.")?;
    let items = config
        .items
        .get(id)
        .ok_or("Missing search item permissions.")?;
    let save = matches!(change, ItemChange::Save(_));
    let mut item = match change {
        ItemChange::Save(i) | ItemChange::Remove(i) => i,
    };
    item.validate(&plugin.manifest)?;
    let old = items.iter().find(|i| i.id == item.id);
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
        for starter in items {
            put(starter)?;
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
        db.execute("DELETE FROM favorites WHERE id=?1", [item.command(id).id])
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
    for permission in [PluginPermission::Storage, PluginPermission::LiveSearch] {
        require_plugin_permission(&registry, &plugin_id, session, permission)?;
    }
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
    Ok(config.items.get(&plugin_id).cloned().unwrap_or_default())
}

#[derive(Serialize, Type)]
pub struct LiveBundle {
    id: String,
    name: String,
    icon: String,
    source: PluginSource,
    revision: u32,
    generation: u32,
    aliases: HashMap<String, String>,
    preferences: HashMap<String, String>,
    items: Vec<DynamicItem>,
    code: String,
}

#[tauri::command]
#[specta::specta]
pub fn live_search_bundles(
    window: WebviewWindow,
    registry: tauri::State<Registry>,
) -> Vec<LiveBundle> {
    if window.label() != "main" {
        return vec![];
    }
    let config = registry.config.read().unwrap();
    config
        .plugins
        .iter()
        .filter(|p| config.enabled(*p) && config.live.contains(p.id()))
        .filter_map(|p| {
            let aliases = p
                .manifest
                .commands
                .iter()
                .filter_map(|cmd| {
                    let options = config.options.commands.get(&p.command_full_id(&cmd.id))?;
                    options
                        .enabled
                        .then(|| (cmd.id.clone(), options.alias.clone()))
                })
                .collect();
            Some(LiveBundle {
                id: p.id().into(),
                name: p.name().into(),
                icon: p.icon().into(),
                source: p.source,
                revision: p.fingerprint,
                generation: config.revision,
                aliases,
                preferences: p
                    .manifest
                    .preferences
                    .iter()
                    .map(|f| (f.key.clone(), config.options.get(p.id(), &f.key).to_owned()))
                    .collect(),
                items: config
                    .items
                    .get(p.id())
                    .into_iter()
                    .flatten()
                    .filter(|i| i.enabled)
                    .cloned()
                    .collect(),
                code: p.read_bundle_code().ok()?,
            })
        })
        .collect()
}

#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum LiveAction {
    Copy {
        text: String,
        #[serde(default)]
        hide: bool,
    },
    Url {
        url: String,
    },
    Prompt {
        label: String,
    },
}

#[tauri::command]
#[specta::specta]
pub async fn live_search_action(
    window: WebviewWindow,
    plugin_id: String,
    id: String,
    revision: u32,
    generation: u32,
    action: LiveAction,
) -> Result<Outcome, String> {
    let app = window.app_handle();
    {
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        let plugin = config
            .plugins
            .iter()
            .find(|p| p.id() == plugin_id && p.fingerprint == revision && config.enabled(*p))
            .ok_or("Plugin unavailable.")?;
        let declared = plugin.manifest.commands.iter().any(|c| {
            c.id == id
                && config
                    .options
                    .commands
                    .get(&plugin.command_full_id(&id))
                    .is_some_and(|o| o.enabled)
        });
        let registered = config
            .items
            .get(&plugin_id)
            .is_some_and(|items| items.iter().any(|i| i.enabled && i.id == id));
        if window.label() != "main"
            || generation != config.revision
            || !config.live.contains(&plugin_id)
            || !(declared || registered)
        {
            return Err("Search result expired.".into());
        }
        match &action {
            LiveAction::Copy { text, hide }
                if plugin.has_permission(PluginPermission::Clipboard) && text.len() <= 65536 =>
            {
                drop(config);
                clipboard::copy_text(&window, text, false)?;
                return Ok(Outcome::Copied { hide: *hide });
            }
            LiveAction::Prompt { label } if !label.is_empty() && label.len() <= 320 => {
                return Ok(Outcome::Prompt(label.clone()))
            }
            LiveAction::Url { url }
                if plugin.has_permission(PluginPermission::OpenUrl)
                    && url.len() <= 65536
                    && tauri::Url::parse(url).is_ok_and(|u| {
                        matches!(u.scheme(), "http" | "https")
                            && u.host_str().is_some()
                            && u.username().is_empty()
                            && u.password().is_none()
                    }) => {}
            _ => return Err("Invalid or unauthorized search action.".into()),
        }
    }
    if let LiveAction::Url { url } = action {
        crate::open_browser(app.clone(), url).await?;
        crate::hide_launcher(app);
    }
    Ok(Outcome::Done)
}
