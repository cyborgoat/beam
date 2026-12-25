use super::*;
use crate::plugins::Outcome;
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};

pub(super) fn search_identity(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(crate) fn live_grants(
    db: &Connection,
    plugins: &[DynamicPlugin],
) -> rusqlite::Result<HashSet<String>> {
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
    }
    Ok(granted)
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

#[derive(Serialize, Type)]
pub struct LiveBundle {
    command_prefix: String,
    id: String,
    name: String,
    icon: String,
    source: PluginSource,
    revision: u32,
    generation: u32,
    aliases: HashMap<String, String>,
    preferences: HashMap<String, String>,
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
        .filter(|p| config.enabled(p) && config.live.contains(p.id()))
        .filter_map(|p| {
            let aliases = p
                .manifest
                .commands
                .iter()
                .filter_map(|cmd| {
                    let options = config.options.commands.get(&cmd.full_id)?;
                    options
                        .enabled
                        .then(|| (cmd.id.clone(), options.alias.clone()))
                })
                .collect();
            Some(LiveBundle {
                command_prefix: crate::plugins::command_prefix(p.id()),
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
            .session(&plugin_id, revision)
            .ok_or("Plugin unavailable.")?;
        let declared = plugin.enabled_command(&id, &config).is_some();
        if window.label() != "main"
            || generation != config.revision
            || !config.live.contains(&plugin_id)
            || !declared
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
