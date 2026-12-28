use super::*;
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceSpec {
    pub extensions: Vec<String>,
}
impl WorkspaceSpec {
    pub(super) fn allows(&self, path: &Path) -> bool {
        self.extensions.iter().any(|e| {
            e == "*"
                || path
                    .extension()
                    .and_then(|x| x.to_str())
                    .is_some_and(|x| x.eq_ignore_ascii_case(e))
        })
    }
    pub(super) fn markdown_only(&self) -> bool {
        self.extensions
            .iter()
            .all(|e| matches!(e.as_str(), "md" | "markdown"))
    }
}
pub(in crate::plugins::dynamic) fn validate(m: &PluginManifest) -> Result<(), String> {
    let read = m.permissions.contains(&PluginPermission::WorkspaceRead);
    if read != m.workspace.is_some()
        || !read && m.permissions.contains(&PluginPermission::WorkspaceWrite)
    {
        return Err("Invalid workspace permissions".into());
    }
    if let Some(spec) = &m.workspace {
        let exts = &spec.extensions;
        if exts.is_empty()
            || exts.len() > 64
            || exts.iter().collect::<HashSet<_>>().len() != exts.len()
            || !exts.iter().all(|e| {
                e == "*" && exts.len() == 1
                    || (1..=20).contains(&e.len())
                        && e.bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            })
        {
            return Err("Invalid workspace.extensions".into());
        }
    }
    Ok(())
}
pub(super) enum Access {
    Read,
    Write,
    ToolRead,
    ToolWrite,
}

fn scope(app: &AppHandle, id: &str, session: u32, access: Access) -> Result<WorkspaceSpec, String> {
    let registry = app.state::<Registry>();
    require_plugin_permission(
        &registry,
        id,
        session,
        if matches!(access, Access::Write | Access::ToolWrite) {
            PluginPermission::WorkspaceWrite
        } else {
            PluginPermission::WorkspaceRead
        },
    )?;
    let config = registry.config.read().unwrap();
    config
        .plugin(id)
        .filter(|p| p.fingerprint == session)
        .and_then(|p| p.manifest.workspace.clone())
        .filter(|s| !matches!(access, Access::ToolRead | Access::ToolWrite) || s.markdown_only())
        .ok_or("Workspace access unavailable.".into())
}
pub(super) fn with_workspace<T>(
    app: &AppHandle,
    plugin_id: &str,
    session: u32,
    access: Access,
    operation: impl FnOnce(&mut Workspace) -> Result<T, String>,
) -> Result<Option<T>, String> {
    let index = app.state::<Index>();
    let state = app.state::<Workspaces>();
    let mut all = state.0.lock().unwrap();
    let root: Option<String> = index
        .db
        .lock()
        .unwrap()
        .0
        .query_row(
            "SELECT root FROM workspace_grants WHERE plugin=?1 AND fingerprint=?2",
            rusqlite::params![plugin_id, session],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    let allowed = scope(app, plugin_id, session, access)?;
    let Some(root) = root else { return Ok(None) };
    if all
        .get(plugin_id)
        .is_some_and(|files| files.root != Path::new(&root) || files.scope != allowed)
    {
        all.remove(plugin_id);
    }
    let files = all.entry(plugin_id.to_owned()).or_insert_with(|| {
        let mut files = Workspace::new(root.into(), allowed);
        files.watch(app.clone(), plugin_id.to_owned());
        files
    });
    operation(files).map(Some)
}

#[tauri::command]
#[specta::specta]
pub async fn workspace_folder(
    window: WebviewWindow,
    plugin_id: String,
    action: String,
) -> Result<Option<String>, String> {
    let app = window.app_handle().clone();
    let registry = app.state::<Registry>();
    let (session, name, access) = {
        let cfg = registry.config.read().unwrap();
        let plugin = cfg
            .plugins
            .iter()
            .find(|p| {
                p.manifest.id == plugin_id && p.has_permission(PluginPermission::WorkspaceRead)
            })
            .ok_or("Workspace plugin unavailable.")?;
        let types = plugin
            .manifest
            .workspace
            .as_ref()
            .unwrap()
            .extensions
            .join(", ");
        if action == "scope" {
            return Ok(Some(types));
        }
        let mode = if plugin.has_permission(PluginPermission::WorkspaceWrite) {
            "read, write, move and trash"
        } else {
            "read"
        };
        (
            plugin.fingerprint,
            plugin.manifest.name.clone(),
            format!(
                "{mode} {} in this folder and subfolders",
                if types == "*" {
                    "ALL file types (*)"
                } else {
                    &types
                }
            ),
        )
    };
    let index = app.state::<Index>();
    if action == "status" {
        return index
            .db
            .lock()
            .unwrap()
            .0
            .query_row(
                "SELECT root FROM workspace_grants WHERE plugin=?1 AND fingerprint=?2",
                rusqlite::params![plugin_id, session],
                |r| r.get(0),
            )
            .optional()
            .map_err(err);
    }
    let selected = if action == "choose" {
        let _guard = crate::acquire_dialog_guard(&app).ok_or("Another dialog is open.")?;
        let selected = tauri::async_runtime::spawn_blocking(move || {
            window
                .dialog()
                .file()
                .set_parent(&window)
                .set_title(format!("Allow {name} to {access}"))
                .blocking_pick_folder()
        })
        .await
        .map_err(err)?;
        let Some(path) = selected else {
            return Ok(None);
        };
        let path = path.into_path().map_err(|_| "Invalid folder")?;
        if symlink(&fs::symlink_metadata(&path).map_err(err)?) {
            return Err("Choose a real directory.".into());
        }
        let root = fs::canonicalize(path).map_err(err)?;
        if !root.is_dir() || root.parent().is_none() {
            return Err("Select a specific workspace folder.".into());
        }
        Some(root.to_str().ok_or("Invalid folder path")?.to_owned())
    } else if action == "disconnect" && window.label() == crate::preferences::WINDOW_LABEL {
        None
    } else {
        return Err("Invalid folder action".into());
    };
    {
        let db = index.db.lock().unwrap();
        let cfg = registry.config.read().unwrap();
        if !cfg
            .plugins
            .iter()
            .any(|p| p.manifest.id == plugin_id && p.fingerprint == session)
        {
            return Err("Plugin changed.".into());
        }
        if let Some(root) = &selected {
            db.0.execute(
                "INSERT OR REPLACE INTO workspace_grants VALUES (?1,?2,?3)",
                rusqlite::params![plugin_id, root, session],
            )
            .map_err(err)?;
        } else {
            db.0.execute("DELETE FROM workspace_grants WHERE plugin=?1", [&plugin_id])
                .map_err(err)?;
        }
    }
    refresh_grants(&app, &plugin_id);
    Ok(selected)
}
