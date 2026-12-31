use super::*;
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceSpec {
    #[serde(default)]
    pub multiple: bool,
    #[serde(default, rename = "locationLabel")]
    pub location_label: Option<String>,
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
    pub(super) fn access_description(&self, write: bool) -> String {
        let types = self.extensions.join(", ");
        let types = if types == "*" {
            crate::i18n::tr("ALL file types (*)")
        } else {
            &types
        };
        if crate::i18n::chinese() {
            let mode = if write {
                "读取、写入、移动和删除"
            } else {
                "读取"
            };
            format!("{mode}此文件夹及子文件夹中的文件（{types}）")
        } else {
            let mode = if write {
                "read, write, move and trash"
            } else {
                "read"
            };
            format!("{mode} {types} in this folder and subfolders")
        }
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
        if spec.location_label.as_ref().is_some_and(|label| {
            !spec.multiple
                || label.trim().is_empty()
                || label.chars().count() > 64
                || label.chars().any(char::is_control)
        }) {
            return Err("Invalid workspace.locationLabel".into());
        }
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
    let (session, title, spec) = {
        let cfg = registry.config.read().unwrap();
        let plugin = cfg
            .plugins
            .iter()
            .find(|p| {
                p.manifest.id == plugin_id && p.has_permission(PluginPermission::WorkspaceRead)
            })
            .ok_or("Workspace plugin unavailable.")?;
        let spec = plugin.manifest.workspace.as_ref().unwrap();
        let name = &plugin.manifest.name;
        let access =
            spec.access_description(plugin.has_permission(PluginPermission::WorkspaceWrite));
        let title = if crate::i18n::chinese() {
            format!("允许 {name} {access}")
        } else {
            format!("Allow {name} to {access}")
        };
        if action.starts_with("create:") && !plugin.has_permission(PluginPermission::WorkspaceWrite)
        {
            return Err("Missing workspace:write permission.".into());
        }
        (plugin.fingerprint, title, spec.clone())
    };
    let multiple = spec.multiple;
    let index = app.state::<Index>();
    static SWITCH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _switch = if matches!(action.as_str(), "settings" | "choices" | "configured") {
        None
    } else {
        Some(
            SWITCH
                .try_lock()
                .map_err(|_| "Another workspace operation is in progress.")?,
        )
    };
    let (current, location) = {
        let db = index.db.lock().unwrap();
        let read = |sql: &str| -> Result<Option<String>, String> {
            db.0.query_row(sql, rusqlite::params![plugin_id, session], |r| r.get(0))
                .optional()
                .map_err(err)
        };
        let current = read("SELECT root FROM workspace_grants WHERE plugin=?1 AND fingerprint=?2")?;
        let location =
            read("SELECT root FROM workspace_locations WHERE plugin=?1 AND fingerprint=?2")?;
        (current, location)
    };
    if action == "settings" && window.label() == crate::preferences::WINDOW_LABEL {
        return Ok(Some(
            json!({
                "multiple": multiple, "scope": spec.extensions.join(", "),
                "label": spec.location_label, "location": location, "active": current,
            })
            .to_string(),
        ));
    }
    if multiple && action == "configured" {
        return Ok(location.as_ref().map(|_| "true".into()));
    }
    let roots = || -> Result<Vec<String>, String> {
        if let Some(parent) = &location {
            children(Path::new(parent))
        } else {
            // A standalone grant never authorizes discovery of its siblings.
            Ok(current.iter().cloned().collect())
        }
    };
    if multiple && action == "choices" {
        if let Some(parent) = &location {
            watch_location(&app, &plugin_id, Path::new(parent));
        }
        let mut paths = roots()?;
        if let Some(active) = &current {
            paths.retain(|path| path != active);
            paths.insert(0, active.clone());
        }
        return Ok(Some(
            json!(paths
                .iter()
                .map(|path| json!({
                    "id": root_id(path), "active": Some(path) == current.as_ref(),
                    "name": Path::new(path).file_name().unwrap_or_default().to_string_lossy(),
                    "available": available(path),
                }))
                .collect::<Vec<_>>())
            .to_string(),
        ));
    }

    let mut next_location = location.clone();
    let create = action
        .strip_prefix("create:")
        .filter(|_| multiple)
        .map(valid_name)
        .transpose()?;
    let selected = if action == "choose" {
        let _guard = crate::acquire_dialog_guard(&app).ok_or("Another dialog is open.")?;
        let title = if multiple {
            let label = spec.location_label.as_deref().unwrap_or("Location");
            format!("{label} — {title}")
        } else {
            title
        };
        let selected = tauri::async_runtime::spawn_blocking(move || {
            window
                .dialog()
                .file()
                .set_parent(&window)
                .set_title(title)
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
        let path = root.to_str().ok_or("Invalid folder path")?.to_owned();
        if multiple {
            let paths = children(&root)?;
            next_location = Some(path);
            initial_child(&paths, current.as_deref())
        } else {
            Some(path)
        }
    } else if action == "disconnect" && window.label() == crate::preferences::WINDOW_LABEL {
        next_location = None;
        None
    } else if let Some(name) = create {
        let parent = location.as_deref().ok_or("Choose a location first.")?;
        let path = Path::new(parent).join(name);
        Some(path.to_str().ok_or("Invalid folder path")?.to_owned())
    } else if multiple {
        let (op, id) = action
            .split_once(':')
            .ok_or("Invalid workspace operation.")?;
        let path = roots()?
            .into_iter()
            .find(|r| root_id(r) == id)
            .ok_or("Unknown workspace.")?;
        if !available(&path) {
            return Err("The folder is unavailable.".into());
        }
        match op {
            "reveal" => {
                app.opener().reveal_item_in_dir(&path).map_err(err)?;
                return Ok(None);
            }
            "activate" => Some(path),
            _ => return Err("Invalid workspace operation.".into()),
        }
    } else {
        return Err("Invalid folder action".into());
    };
    if current == selected && next_location == location && create.is_none() {
        return Ok(next_location.or(selected));
    }
    let switching = multiple && current.is_some() && current != selected;
    if switching {
        for label in [
            "main".to_owned(),
            format!("{}{plugin_id}", crate::editor_windows::PREFIX),
        ] {
            if let Err(error) = prepare_window(&app, &plugin_id, &label).await {
                let _ = app.emit("beam://workspace-finished", (&plugin_id, ""));
                return Err(error);
            }
        }
    }
    let result = (|| -> Result<(), String> {
        let files = app.state::<Workspaces>();
        let _lock = files.0.lock().unwrap();
        let db = index.db.lock().unwrap();
        let cfg = registry.config.read().unwrap();
        if !cfg
            .plugins
            .iter()
            .any(|p| p.manifest.id == plugin_id && p.fingerprint == session)
        {
            return Err("Plugin changed.".into());
        }
        let tx = db.0.unchecked_transaction().map_err(err)?;
        retention::forget(&tx, &plugin_id)?;
        if let Some(parent) = &next_location {
            let parent = Path::new(parent);
            check(parent, parent)?;
            if selected
                .as_deref()
                .is_some_and(|path| Path::new(path).parent() != Some(parent))
            {
                return Err("Choose a direct subfolder.".into());
            }
        }
        retention::save(
            &tx,
            &plugin_id,
            session,
            next_location.as_deref(),
            selected.as_deref(),
        )?;
        if let Some(root) = &selected {
            if create.is_some() {
                fs::create_dir(root).map_err(write_error)?;
            } else if !available(root) {
                return Err("The folder is unavailable.".into());
            }
        }
        tx.commit().map_err(err)
    })();
    if switching {
        let id = if result.is_ok() {
            selected
                .as_deref()
                .map(root_id)
                .unwrap_or_else(|| "disconnect".into())
        } else {
            String::new()
        };
        let _ = app.emit("beam://workspace-finished", (&plugin_id, id));
    }
    result?;
    refresh_grants(&app, &plugin_id);
    Ok(next_location.or(selected))
}

fn root_id(path: &str) -> String {
    digest(Path::new(path).as_os_str().as_encoded_bytes())
}
fn available(path: &str) -> bool {
    let root = Path::new(path);
    root.is_dir() && fs::canonicalize(root).is_ok_and(|p| p == root)
}
// The location can be empty. Its watcher is independent of the active document index.
fn watch_location(app: &AppHandle, id: &str, parent: &Path) {
    let state = app.state::<Workspaces>();
    let mut watchers = state.1.lock().unwrap();
    if watchers.contains_key(id) || check(parent, parent).is_err() {
        return;
    }
    let app = app.clone();
    let plugin = id.to_owned();
    let root = parent.to_owned();
    if let Ok(mut watcher) =
        notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            if event.is_ok_and(|ev| {
                !ev.kind.is_access()
                    && ev
                        .paths
                        .iter()
                        .any(|p| p.parent() == Some(root.as_path()) && (p.is_dir() || !p.exists()))
            }) {
                let _ = app.emit("beam://workspace-changed", &plugin);
            }
        })
    {
        if watcher.watch(parent, RecursiveMode::NonRecursive).is_ok() {
            watchers.insert(id.to_owned(), watcher);
        }
    }
}

// Discover only immediate, visible, real directories. Do not scan their contents.
pub(super) fn children(parent: &Path) -> Result<Vec<String>, String> {
    check(parent, parent)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(parent).map_err(err)? {
        let entry = entry.map_err(err)?;
        let path = entry.path();
        if entry.file_name().to_string_lossy().starts_with('.')
            || !fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir() && !symlink(&m))
        {
            continue;
        }
        if let Some(path) = path.to_str() {
            entries.push(path.to_owned());
        }
    }
    entries.sort();
    Ok(entries)
}

pub(super) fn initial_child(paths: &[String], active: Option<&str>) -> Option<String> {
    if let [only] = paths {
        return Some(only.clone());
    }
    paths.iter().find(|p| Some(p.as_str()) == active).cloned()
}

// Do not retire a grant until the detached window has flushed every draft.
async fn prepare_window(app: &AppHandle, plugin: &str, label: &str) -> Result<(), String> {
    use tauri::Listener;
    let Some(editor) = app.get_webview_window(label) else {
        return Ok(());
    };
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let event = format!(
        "beam://workspace-ready-{}",
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    );
    let (tx, rx) = tokio::sync::oneshot::channel();
    let listener = app.once(event.clone(), move |e| {
        let _ = tx.send(serde_json::from_str::<String>(e.payload()));
    });
    let result = async {
        editor
            .emit_to(editor.label(), "beam://workspace-prepare", (plugin, event))
            .map_err(err)?;
        let error = tokio::time::timeout(std::time::Duration::from_secs(40), rx)
            .await
            .map_err(|_| "The editor is busy. Try again.")?
            .map_err(err)?
            .map_err(err)?;
        if !error.is_empty() {
            return Err(error);
        }
        Ok(())
    }
    .await;
    app.unlisten(listener);
    result
}
