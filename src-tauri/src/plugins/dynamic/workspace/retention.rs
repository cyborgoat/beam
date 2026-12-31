//! Keep compatible grants across package swaps. Only the active child is indexed.
use super::*;
use crate::i18n::{chinese, tr};
use rusqlite::{params, Connection, Transaction};

#[derive(Serialize, Deserialize, PartialEq, Eq)]
pub struct Folder {
    root: Option<String>,
    #[serde(default)]
    location: Option<String>,
    source: String,
    extensions: Vec<String>,
    write: bool,
    worker: [u8; 32],
}

impl Folder {
    fn bind(plugin: &DynamicPlugin, root: Option<String>, source: String) -> Option<Self> {
        let mut extensions = plugin.manifest.workspace.as_ref()?.extensions.clone();
        extensions.sort_unstable();
        Some(Self {
            location: None,
            root,
            source,
            extensions,
            write: plugin.has_permission(PluginPermission::WorkspaceWrite),
            worker: plugin.worker_digest?,
        })
    }

    pub fn load(db: &Connection, config: &Config, id: &str) -> Result<Option<Self>, String> {
        if let Some(plugin) = config.plugin(id) {
            let row = db
                .query_row(
                    "SELECT g.root, l.root, i.source FROM plugin_installs i
                     LEFT JOIN workspace_grants g ON i.id=g.plugin AND g.fingerprint=?2
                     LEFT JOIN workspace_locations l ON i.id=l.plugin AND l.fingerprint=?2
                     WHERE i.id=?1 AND (g.root IS NOT NULL OR l.root IS NOT NULL)",
                    params![id, plugin.fingerprint],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()
                .map_err(err)?;
            let Some((root, location, source)) = row else {
                return Ok(None);
            };
            let Some(mut folder) = Self::bind(plugin, root, source) else {
                return Ok(None);
            };
            folder.location = location;
            return Ok(Some(folder));
        }
        let bookmark: Option<String> = db
            .query_row(
                "SELECT value FROM workspace_bookmarks WHERE plugin=?1",
                [id],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        Ok(bookmark.and_then(|value| serde_json::from_str(&value).ok()))
    }

    pub fn transfer(self, plugin: &DynamicPlugin, source: &str) -> Option<Transfer> {
        let mut next = Self::bind(plugin, self.root.clone(), source.to_owned())?;
        if plugin.manifest.workspace.as_ref()?.multiple {
            next.location = self.location.clone();
        }
        (self.extensions == next.extensions && self.write == next.write)
            .then_some(Transfer { old: self, next })
    }
}

#[derive(PartialEq, Eq)]
pub struct Transfer {
    old: Folder,
    next: Folder,
}

impl Transfer {
    // Compatibility was checked by Folder::transfer. Local builds and the
    // official catalog can replace each other. A different custom registry
    // still needs approval before it can inherit another source's grant.
    pub fn needs_confirmation(&self) -> bool {
        let standard = |source: &str| matches!(source, "file" | PLUGIN_CATALOG_URL);
        self.old.source != self.next.source
            && !(standard(&self.old.source) && standard(&self.next.source))
    }

    pub fn confirm(&self, app: &AppHandle, id: &str) -> Result<bool, String> {
        let _guard = crate::acquire_dialog_guard(app).ok_or("Another dialog is open.")?;
        let spec = WorkspaceSpec {
            multiple: false,
            location_label: None,
            extensions: self.next.extensions.clone(),
        };
        let access = spec.access_description(self.next.write);
        let reason = if chinese() {
            format!(
                "安装来源已从 {} 更改为 {}。",
                self.old.source, self.next.source
            )
        } else {
            format!(
                "The installation source changed from {} to {}.",
                self.old.source, self.next.source
            )
        };
        let root = self
            .next
            .location
            .iter()
            .chain(&self.next.root)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n");
        let message = if chinese() {
            format!("{reason}\n\n允许 {id} {access}？\n\n{root}\n\n取消后将保留当前的安装状态。")
        } else {
            format!("{reason}\n\nAllow {id} to {access}?\n\n{root}\n\nCancel to leave the current installation unchanged.")
        };
        Ok(app
            .dialog()
            .message(message)
            .title(tr("Keep workspace folder?"))
            .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancelCustom(
                tr("Install and Keep Folder").into(),
                tr("Cancel").into(),
            ))
            .blocking_show())
    }
}

pub fn forget(tx: &Transaction<'_>, id: &str) -> Result<(), String> {
    tx.execute("DELETE FROM workspace_locations WHERE plugin=?1", [id])
        .map_err(err)?;
    tx.execute("DELETE FROM workspace_grants WHERE plugin=?1", [id])
        .map_err(err)?;
    tx.execute("DELETE FROM workspace_bookmarks WHERE plugin=?1", [id])
        .map_err(err)?;
    Ok(())
}

// Run in the same transaction as the package change. Recheck both ends of any
// confirmed transfer after the dialog, including the folder and worker bytes.
pub fn apply(
    db: &Transaction<'_>,
    id: &str,
    previous: Option<Folder>,
    installed: Option<(&DynamicPlugin, &str)>,
    approved: Option<&Transfer>,
) -> Result<(), String> {
    forget(db, id)?;
    let Some(folder) = previous else {
        return Ok(());
    };
    let Some((plugin, source)) = installed else {
        db.execute(
            "INSERT INTO workspace_bookmarks (plugin, value) VALUES (?1,?2)",
            params![id, serde_json::to_string(&folder).map_err(err)?],
        )
        .map_err(err)?;
        return Ok(());
    };
    if let Some(transfer) = folder.transfer(plugin, source) {
        if transfer.needs_confirmation() && Some(&transfer) != approved {
            return Err("Workspace access changed during installation. Please try again.".into());
        }
        save(
            db,
            id,
            plugin.fingerprint,
            transfer.next.location.as_deref(),
            transfer.next.root.as_deref(),
        )?;
    }
    Ok(())
}

pub(super) fn save(
    db: &Transaction<'_>,
    id: &str,
    session: u32,
    location: Option<&str>,
    active: Option<&str>,
) -> Result<(), String> {
    if let Some(path) = location {
        db.execute(
            "INSERT INTO workspace_locations VALUES (?1,?2,?3)",
            params![id, path, session],
        )
        .map_err(err)?;
    }
    if let Some(path) = active {
        db.execute(
            "INSERT INTO workspace_grants VALUES (?1,?2,?3)",
            params![id, path, session],
        )
        .map_err(err)?;
    }
    Ok(())
}
