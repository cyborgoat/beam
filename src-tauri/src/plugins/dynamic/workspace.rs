mod grants;
pub use grants::*;
mod folders;
mod attachments;
pub use attachments::*;
mod images;
mod index;
pub(super) mod retention;
pub use images::*;
mod review;
use folders::FolderSnapshot;
pub(super) use review::{agent_folder, agent_read, agent_write, WorkspaceUndo};
mod frontmatter;
#[cfg(test)]
mod tests;
use super::*;
use crate::error_message as err;
use frontmatter::Document;
use rusqlite::OptionalExtension;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::sync::{atomic::AtomicBool, Arc};

const LIMIT: u64 = 256 * 1024;
mod files;
use files::*;
pub(super) const WIDGET_INDEX: &str = "workspace:index";
pub(super) const FLAG_PREFIX: &str = "flag:";

const CONFLICT: &str = "The file changed outside Beam. Reload it or save a copy.";
fn markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("md") || s.eq_ignore_ascii_case("markdown"))
}
pub fn refresh_grants(app: &AppHandle, plugin_id: &str) {
    app.state::<Workspaces>().1.lock().unwrap().remove(plugin_id);
    app.state::<Workspaces>()
        .0
        .lock()
        .unwrap()
        .remove(plugin_id);
    notify_views(app, plugin_id);
}

fn notify_views(app: &AppHandle, plugin_id: &str) {
    let _ = app.emit("beam://workspace-changed", plugin_id);
    widgets::changed(app, plugin_id, WIDGET_INDEX);
}
#[derive(Default)]
pub struct Workspaces(
    Mutex<HashMap<String, Workspace>>,
    Mutex<HashMap<String, notify::RecommendedWatcher>>,
);
struct Workspace {
    scope: WorkspaceSpec,
    root: PathBuf,
    files: HashMap<String, Entry>,
    // Host-only metadata. Never include this in plugin searches, tools or widgets.
    attachments: Option<HashMap<String, Vec<WorkspaceAttachment>>>,
    dirs: Vec<String>,
    watcher: Option<notify::RecommendedWatcher>,
    warning: bool,
    stale: Arc<AtomicBool>,
}
struct Entry {
    relative: String,
    revision: String,
    modified: SystemTime,
    len: u64,
    search: String,
    tags: Vec<String>,
    metadata_error: Option<String>,
    problem: Option<String>,
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn symlink(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.is_symlink()
}
fn check(root: &Path, path: &Path) -> Result<(), String> {
    if !path.starts_with(root)
        || path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        || fs::canonicalize(path).map_err(err)? != path
        || symlink(&fs::symlink_metadata(path).map_err(err)?)
    {
        return Err("The file moved or points outside this folder.".into());
    }
    Ok(())
}
fn read(root: &Path, path: &Path) -> Result<String, String> {
    check(root, path)?;
    let f = fs::File::open(path).map_err(err)?;
    if !f.metadata().map_err(err)?.is_file() {
        return Err("Not a file.".into());
    }
    let mut bytes = Vec::new();
    f.take(LIMIT + 1).read_to_end(&mut bytes).map_err(err)?;
    if bytes.len() as u64 > LIMIT {
        return Err("Over 256 KiB. Open in the default editor.".into());
    }
    String::from_utf8(bytes).map_err(|_| "Unsupported encoding. Open in the default editor.".into())
}
fn write(root: &Path, path: &Path, body: &str, expected: Option<&str>) -> Result<(), String> {
    if body.len() as u64 > LIMIT {
        return Err("Markdown documents are limited to 256 KiB.".into());
    }
    store(root, path, body.as_bytes(), expected)
}
fn valid_name(title: &str) -> Result<&str, String> {
    let title = title.trim();
    let stem = title
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if title.is_empty() {
        return Err("Enter a name.".into());
    }
    if let Some(c) = title.chars().find(|c| r#"/\:*?"<>|"#.contains(*c)) {
        return Err(format!("A name cannot contain “{c}”."));
    }
    if title.chars().any(char::is_control) {
        return Err("A name cannot contain control characters.".into());
    }
    if title.starts_with('.') || title.ends_with('.') {
        return Err("A name cannot start or end with a dot.".into());
    }
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit()
    {
        return Err(format!("“{stem}” is a reserved system name."));
    }
    Ok(title)
}

fn destination(root: &Path, folder: &str, title: &str) -> Result<PathBuf, String> {
    let title = valid_name(title)?;
    let dir = root.join(folder);
    check(root, &dir)?;
    Ok(dir.join(if markdown(Path::new(title)) {
        title.to_owned()
    } else {
        format!("{title}.md")
    }))
}
fn preserve_format(body: &str, content: &str) -> String {
    let mut text = body.replace("\r\n", "\n");
    if content.contains("\r\n") {
        text = text.replace('\n', "\r\n")
    }
    if content.starts_with('\u{feff}') {
        text.insert(0, '\u{feff}')
    }
    text
}

fn move_document(
    root: &Path,
    path: &Path,
    to: &Path,
    revision: &str,
    text: &str,
) -> Result<(), String> {
    if to == path {
        return write(root, path, text, Some(revision));
    }
    // Commit the destination without replacing any existing file. Only remove
    // the original after a second revision check, undoing our write on error.
    write(root, to, text, None)?;
    let commit = || {
        if read(root, to).map_err(|_| CONFLICT)? != text
            || digest(read(root, path).map_err(|_| CONFLICT)?.as_bytes()) != revision
        {
            return Err(CONFLICT.to_string());
        }
        fs::set_permissions(to, fs::metadata(path).map_err(err)?.permissions()).map_err(err)?;
        fs::remove_file(path).map_err(err)
    };
    if let Err(error) = commit() {
        if read(root, to).is_ok_and(|current| current == text) && fs::remove_file(to).is_ok() {
            return Err(error);
        }
        return Err(format!("{error} Check both locations before retrying."));
    }
    Ok(())
}

impl Workspace {
    fn validate_folder(&self, workspace: &str, folder: &str) -> Result<(), String> {
        if workspace != digest(self.root.as_os_str().as_encoded_bytes()) {
            return Err(
                "Your workspace folder changed. Reconnect the original folder to save.".into(),
            );
        }
        if !self.dirs.iter().any(|dir| dir == folder) {
            return Err("Choose an existing folder.".into());
        }
        check(&self.root, &self.root.join(folder))
    }

    fn new(root: PathBuf, scope: WorkspaceSpec) -> Self {
        Self {
            scope,
            root,
            files: HashMap::new(),
            attachments: None,
            dirs: vec![],
            watcher: None,
            warning: false,
            stale: Arc::new(AtomicBool::new(true)),
        }
    }
    fn handle(&mut self, req: WorkspaceRequest, app: Option<&AppHandle>) -> Result<Value, String> {
        self.apply(req, app, &mut None)
    }

    fn apply(
        &mut self,
        req: WorkspaceRequest,
        app: Option<&AppHandle>,
        undo: &mut Option<WorkspaceUndo>,
    ) -> Result<serde_json::Value, String> {
        use serde_json::json;
        check(&self.root, &self.root)?;
        let workspace = digest(self.root.as_os_str().as_encoded_bytes());
        if let WorkspaceRequest::Search { query, refresh } = req {
            if refresh || self.stale.load(Ordering::Acquire) {
                self.scan()?
            }
            let files = self.matches(&query);
            let items: Vec<_> = files
                .into_iter()
                .map(|(id, entry)| {
                    let modified = entry
                        .modified
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default();
                    json!({
                        "id": id, "sizeBytes":entry.len, "path": entry.relative, "tags": entry.tags, "revision": entry.revision,
                        "problem": entry.problem, "metadataError": entry.metadata_error,
                        "modified": modified.as_secs_f64() * 1000.0
                    })
                })
                .collect();
            let mut tags = std::collections::BTreeMap::new();
            for tag in self.files.values().flat_map(|e| &e.tags) {
                tags.entry(tag.to_lowercase()).or_insert(tag);
            }
            return Ok(
                json!({"workspace":workspace,"items":items,"folders":self.dirs,
                "tags":tags.into_values().collect::<Vec<_>>(),"warning":self.warning,"watching":self.watcher.is_some()}),
            );
        }
        // Newly created and moved entries must be immediately addressable by ID.
        if self.stale.load(Ordering::Acquire) {
            self.scan()?;
        }
        if let WorkspaceRequest::CreateFolder {
            workspace,
            parent,
            name,
        } = req
        {
            self.validate_folder(&workspace, &parent)?;
            let relative = Path::new(&parent).join(valid_name(&name)?);
            fs::create_dir(self.root.join(&relative)).map_err(write_error)?;
            return Ok(json!(relative));
        }
        if let WorkspaceRequest::RevealFolder { workspace, folder } = &req {
            self.validate_folder(workspace, folder)?;
            app.ok_or("No window")?
                .opener()
                .reveal_item_in_dir(self.root.join(folder))
                .map_err(err)?;
            return Ok(Value::Null);
        }
        if let WorkspaceRequest::CreateDocument {
            folder,
            title,
            body,
            workspace,
            tags,
            header,
        } = &req
        {
            self.validate_folder(workspace, folder)?;
            let path = destination(&self.root, folder, title)?;
            self.authorize(&path)?;
            let text = Document::parse(header)?.render(tags, body)?;
            write(&self.root, &path, &text, None)?;
            *undo = Some(WorkspaceUndo::new(&path, &text, None));
            return Ok(json!(digest(path.as_os_str().as_encoded_bytes())));
        }
        if let WorkspaceRequest::CreateFile {
            workspace,
            folder,
            name,
            content,
        } = &req
        {
            self.validate_folder(workspace, folder)?;
            let path = self.root.join(folder).join(valid_name(name)?);
            self.authorize(&path)?;
            store(&self.root, &path, &decode(content)?, None)?;
            return Ok(json!(digest(path.as_os_str().as_encoded_bytes())));
        }
        let id = match &req {
            WorkspaceRequest::ReadBytes { id }
            | WorkspaceRequest::WriteBytes { id, .. }
            | WorkspaceRequest::ReadDocument { id }
            | WorkspaceRequest::MoveDocument { id, .. }
            | WorkspaceRequest::UpdateDocument { id, .. }
            | WorkspaceRequest::Rename { id, .. }
            | WorkspaceRequest::Trash { id, .. }
            | WorkspaceRequest::Open { id, .. } => id,
            _ => unreachable!(),
        };
        let e = self.files.get(id).ok_or(CONFLICT)?;
        let path = self.root.join(&e.relative);
        self.authorize(&path)?;
        match &req {
            WorkspaceRequest::ReadBytes { .. } => return read_bytes(&self.root, &path),
            WorkspaceRequest::WriteBytes {
                revision, content, ..
            } => {
                store(&self.root, &path, &decode(content)?, Some(revision))?;
                return Ok(json!(id));
            }
            WorkspaceRequest::MoveDocument {
                workspace,
                folder,
                revision,
                ..
            } => return self.move_file(&path, revision, workspace, folder),
            WorkspaceRequest::Rename {
                title, revision, ..
            } => {
                let to = path.with_file_name(valid_name(title)?);
                self.authorize(&to)?;
                return relocate(&self.root, &path, Some(to), revision);
            }
            WorkspaceRequest::Trash { revision, .. } => {
                return relocate(&self.root, &path, None, revision)
            }
            WorkspaceRequest::Open { reveal: true, .. } => {}
            _ if !markdown(&path) => return Err("Requires a Markdown file.".into()),
            _ => {}
        }
        if let WorkspaceRequest::Open { reveal, .. } = req {
            check(&self.root, &path)?;
            let app = app.ok_or("No window")?;
            let opener = app.opener();
            if reveal {
                opener.reveal_item_in_dir(&path).map_err(err)?
            } else {
                if !app
                    .dialog()
                    .message(format!("Open {} in the default editor?", e.relative))
                    .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancel)
                    .blocking_show()
                {
                    return Ok(Value::Null);
                }
                opener
                    .open_path(path.to_str().ok_or("Invalid path")?, None::<&str>)
                    .map_err(err)?
            }
            return Ok(json!(null));
        }
        let content = read(&self.root, &path).map_err(|e| {
            if matches!(req, WorkspaceRequest::ReadDocument { .. }) {
                e
            } else {
                CONFLICT.into()
            }
        })?;
        let rev = digest(content.as_bytes());
        match req {
            WorkspaceRequest::ReadDocument { .. } => {
                let doc = Document::parse(&content)?;
                return Ok(
                    json!({"body":doc.body,"header":doc.header,"tags":doc.tags,"revision":rev}),
                );
            }
            WorkspaceRequest::UpdateDocument {
                revision,
                workspace,
                folder,
                title,
                tags,
                body,
                ..
            } if revision == rev => {
                self.validate_folder(&workspace, &folder)?;
                let to = destination(&self.root, &folder, &title)?;
                self.authorize(&to)?;
                let rendered = Document::parse(&content)?.render(&tags, &body)?;
                let text = preserve_format(&rendered, &content);
                move_document(&self.root, &path, &to, &rev, &text)?;
                *undo = Some(WorkspaceUndo::new(
                    &to,
                    &text,
                    Some((e.relative.clone(), content)),
                ));
                return Ok(json!(digest(to.as_os_str().as_encoded_bytes())));
            }
            _ => return Err(CONFLICT.into()),
        }
    }
}
#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WorkspaceRequest {
    CreateFile {
        workspace: String,
        folder: String,
        name: String,
        content: String,
    },
    ReadBytes {
        id: String,
    },
    WriteBytes {
        id: String,
        revision: String,
        content: String,
    },
    ReadDocument {
        id: String,
    },
    CreateFolder {
        workspace: String,
        parent: String,
        name: String,
    },
    RevealFolder {
        workspace: String,
        folder: String,
    },
    RenameFolder {
        workspace: String,
        folder: String,
        name: String,
    },
    TrashFolder {
        workspace: String,
        folder: String,
    },
    CreateDocument {
        workspace: String,
        folder: String,
        title: String,
        body: String,
        tags: Vec<String>,
        header: String,
    },
    MoveDocument {
        workspace: String,
        id: String,
        revision: String,
        folder: String,
    },
    UpdateDocument {
        workspace: String,
        id: String,
        revision: String,
        folder: String,
        title: String,
        body: String,
        tags: Vec<String>,
    },
    Search {
        query: String,
        refresh: bool,
    },
    Rename {
        id: String,
        revision: String,
        title: String,
    },
    Trash {
        id: String,
        revision: String,
    },
    Open {
        id: String,
        reveal: bool,
    },
}
// Reuse the authorized workspace, including its watcher. Never put body text,
// paths, draft recovery records or tags in a desktop worker's input.
pub(super) fn widget_index(
    app: &AppHandle,
    plugin: &str,
    session: u32,
    flags: &[String],
) -> Result<String, String> {
    let index = with_workspace(app, plugin, session, Access::Read, |files| {
        if files.watcher.is_none() || files.stale.load(Ordering::Acquire) {
            files.scan()?;
        }
        let keys = app
            .state::<Index>()
            .db
            .lock()
            .unwrap()
            .plugin_kv_list(plugin)
            .map_err(err)?;
        Ok(files.widget_items(&keys.into_iter().collect(), flags))
    })?;
    Ok(index
        .unwrap_or_else(|| json!({"connected": false, "watching": false, "items": []}))
        .to_string())
}

impl Workspace {
    fn widget_items(&self, keys: &HashSet<String>, flags: &[String]) -> Value {
        let items: Vec<_> = self.files.iter().filter_map(|(id, entry)| {
            if entry.problem.is_some() || entry.metadata_error.is_some() {
                return None;
            }
            let title = Path::new(&entry.relative).file_stem()?.to_str()?.trim();
            if title.is_empty() { return None; }
            Some(json!({
                "id": id,
                "title": title,
                "modified": entry.modified.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64,
                "flags":flags.iter().filter(|f|keys.contains(&format!("{FLAG_PREFIX}{id}:{f}"))).collect::<Vec<_>>()
            }))
        }).collect();
        json!({"connected": true, "watching": self.watcher.is_some(), "items": items})
    }
}

// A reviewed folder move may affect many files. Read plugin keys once and
// update the matching associations together, leaving all other records alone.
fn transfer_flags(
    db: &crate::db::Database,
    plugin: &str,
    documents: &Value,
) -> rusqlite::Result<()> {
    let tx = db.0.unchecked_transaction()?;
    for key in db.plugin_kv_list(plugin)? {
        let Some((old, flag)) = key
            .strip_prefix(FLAG_PREFIX)
            .and_then(|s| s.split_once(':'))
        else {
            continue;
        };
        let Some(destination) = documents.get(old) else {
            continue;
        };
        if !valid_slug(flag) || destination.as_str() == Some(old) {
            continue;
        }
        if let Some(id) = destination.as_str() {
            db.plugin_kv_set(plugin, &format!("{FLAG_PREFIX}{id}:{flag}"), "1")?;
        }
        db.plugin_kv_remove(plugin, &key)?;
    }
    tx.commit()
}

fn update_flags(app: &AppHandle, plugin: &str, documents: &Value) {
    let db = app.state::<Index>();
    let db = db.db.lock().unwrap();
    // Filesystem changes are already committed. Still notify open views if
    // local metadata cannot be updated.
    if let Err(error) = transfer_flags(&db, plugin, documents) {
        eprintln!("Could not transfer workspace flags: {error}");
    }
}

fn notify_write(
    app: &AppHandle,
    id: &str,
    session: u32,
    old: Option<String>,
    result: Value,
) -> Value {
    let mut documents = json!({});
    if let Some(ref old) = old {
        documents[old] = result.clone();
        if result.as_str() != Some(old) {
            update_flags(app, id, &documents);
        }
    }
    let change = if old.is_none() {
        "create"
    } else if result.is_null() {
        "delete"
    } else {
        "update"
    };
    let notification = agent::data_changed(
        app,
        id,
        session,
        documents,
        &json!({"affectedIds":result.as_str().into_iter().collect::<Vec<_>>(),"changeType":change}),
    );
    notify_views(app, id);
    notification
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_workspace(
    app: AppHandle,
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    request: WorkspaceRequest,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        match &request {
            WorkspaceRequest::RenameFolder {
                workspace,
                folder,
                name,
            } => {
                let to = Path::new(folder).with_file_name(valid_name(name)?);
                return folders::change(&window, &plugin_id, session, workspace, folder, Some(to))
                    .map(|result| result.to_string())
            }
            WorkspaceRequest::TrashFolder { workspace, folder } => {
                return folders::change(&window, &plugin_id, session, workspace, folder, None)
                    .map(|result| result.to_string())
            }
            _ => {}
        }
        let search = matches!(request, WorkspaceRequest::Search { .. });
        let writing = !matches!(
            request,
            WorkspaceRequest::Search { .. }
                | WorkspaceRequest::ReadBytes { .. }
                | WorkspaceRequest::ReadDocument { .. }
                | WorkspaceRequest::RevealFolder { .. }
                | WorkspaceRequest::Open { .. }
        );
        let access = if writing { Access::Write } else { Access::Read };
        let previous = match &request {
            WorkspaceRequest::MoveDocument { id, .. }
            | WorkspaceRequest::UpdateDocument { id, .. }
            | WorkspaceRequest::Rename { id, .. }
            | WorkspaceRequest::Trash { id, .. } => Some(id.clone()),
            _ => None,
        };
        let result = with_workspace(&app, &plugin_id, session, access, |files| {
            let response = files.handle(request, Some(&app));
            if writing {
                files.stale.store(true, Ordering::Release);
            }
            response
        })?;
        // Other WebViews also need invalidation if filesystem watching isn't available.
        if let Some(value) = result.as_ref().filter(|_| writing) {
            if let Some(old) = previous {
                notify_write(&app, &plugin_id, session, Some(old), value.clone());
            } else {
                notify_views(&app, &plugin_id);
            }
        }
        match result {
            Some(value) => Ok(value.to_string()),
            None if search => Ok("null".to_owned()),
            None => Err("Reconnect your workspace folder.".into()),
        }
    })
    .await
    .map_err(err)?
}
