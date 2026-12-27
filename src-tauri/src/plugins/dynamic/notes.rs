mod frontmatter;
use super::*;
use crate::error_message as err;
use frontmatter::Document;
use rusqlite::OptionalExtension;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::sync::{atomic::AtomicBool, Arc};

const LIMIT: u64 = 256 * 1024;
pub(super) const WIDGET_INDEX: &str = "beam:notes-index";
pub(super) const PIN_PREFIX: &str = "pin-";
const CONFLICT: &str = "The file changed outside Beam. Reload it or save a copy.";
fn markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("md") || s.eq_ignore_ascii_case("markdown"))
}
pub fn refresh_grants(app: &AppHandle, plugin_id: &str) {
    app.state::<Notebooks>().0.lock().unwrap().remove(plugin_id);
    notify_views(app, plugin_id);
}

fn notify_views(app: &AppHandle, plugin_id: &str) {
    let _ = app.emit("beam://notes-changed", plugin_id);
    widgets::changed(app, plugin_id, WIDGET_INDEX);
}
#[derive(Default)]
pub struct Notebooks(Mutex<HashMap<String, Notebook>>);
struct Notebook {
    root: PathBuf,
    files: HashMap<String, Entry>,
    dirs: Vec<String>,
    watcher: Option<notify::RecommendedWatcher>,
    warning: bool,
    stale: Arc<AtomicBool>,
}
struct Entry {
    relative: String,
    revision: Option<String>,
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
        return Err("The note moved or points outside this folder.".into());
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
    let parent = path.parent().ok_or("Missing folder")?;
    check(root, parent)?;
    if body.len() as u64 > LIMIT {
        return Err("Notes are limited to 256 KiB.".into());
    }
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(err)?;
    temp.write_all(body.as_bytes()).map_err(err)?;
    temp.as_file().sync_all().map_err(err)?;
    if let Some(version) = expected {
        let current = read(root, path).map_err(|_| CONFLICT)?;
        if digest(current.as_bytes()) != version {
            return Err(CONFLICT.into());
        }
        temp.as_file()
            .set_permissions(fs::metadata(path).map_err(err)?.permissions())
            .map_err(err)?;
        temp.persist(path).map_err(err)?;
    } else {
        temp.persist_noclobber(path).map_err(err)?;
    }
    Ok(())
}
fn valid_name(title: &str) -> Result<&str, String> {
    let title = title.trim();
    if title.is_empty()
        || title.contains(['/', '\\', ':', '\0', '*', '?', '"', '<', '>', '|'])
        || title.starts_with('.')
        || title.ends_with('.')
        || title.chars().any(char::is_control)
    {
        return Err("Choose a valid note name.".into());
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
    // Commit the destination without replacing any existing note. Only remove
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

impl Notebook {
    fn validate_folder(&self, notebook: &str, folder: &str) -> Result<(), String> {
        if notebook != digest(self.root.as_os_str().as_encoded_bytes()) {
            return Err("Your notes folder changed. Reconnect the original folder to save.".into());
        }
        if !self.dirs.iter().any(|dir| dir == folder) {
            return Err("Choose an existing folder.".into());
        }
        check(&self.root, &self.root.join(folder))
    }

    fn new(root: PathBuf) -> Self {
        Self {
            root,
            files: HashMap::new(),
            dirs: vec![],
            watcher: None,
            warning: false,
            stale: Arc::new(AtomicBool::new(true)),
        }
    }
    fn watch(&mut self, app: AppHandle, plugin_id: String) {
        let stale = self.stale.clone();
        if let Ok(mut watcher) =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if event.is_ok_and(|ev| {
                    !ev.kind.is_access()
                        && ev
                            .paths
                            .iter()
                            .any(|path| markdown(path) || path.is_dir() || !path.exists())
                }) {
                    stale.store(true, Ordering::Release);
                    notify_views(&app, &plugin_id);
                }
            })
        {
            if watcher.watch(&self.root, RecursiveMode::Recursive).is_ok() {
                self.watcher = Some(watcher)
            }
        }
    }
    fn scan(&mut self) -> Result<(), String> {
        check(&self.root, &self.root)?;
        self.stale.store(false, Ordering::Release);
        let mut previous = std::mem::take(&mut self.files);
        self.dirs.clear();
        self.warning = false;
        for entry in walkdir::WalkDir::new(&self.root)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| e.metadata().is_ok_and(|m| !symlink(&m)))
        {
            let Ok(entry) = entry else {
                self.warning = true;
                continue;
            };
            let path = entry.path();
            let Some(relative) = path.strip_prefix(&self.root).ok().and_then(Path::to_str) else {
                continue;
            };
            if entry.file_type().is_dir() {
                self.dirs.push(relative.to_owned());
                continue;
            }
            if !entry.file_type().is_file() || !markdown(path) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let modified = meta.modified().unwrap_or(UNIX_EPOCH);
            let len = meta.len();
            let id = digest(path.as_os_str().as_encoded_bytes());
            let record = previous
                .remove(&id)
                .filter(|old| old.modified == modified && old.len == len)
                .unwrap_or_else(|| {
                    let mut revision = None;
                    let (search, tags, metadata_error, problem) = match read(&self.root, path) {
                        Ok(text) => {
                            revision = Some(digest(text.as_bytes()));
                            match Document::parse(&text) {
                                Ok(doc) => (doc.body.to_lowercase(), doc.tags, None, None),
                                Err(error) => (text.to_lowercase(), vec![], Some(error), None),
                            }
                        }
                        Err(e) => (String::new(), vec![], None, Some(e)),
                    };
                    Entry {
                        relative: relative.to_owned(),
                        revision,
                        modified,
                        len,
                        search,
                        tags,
                        metadata_error,
                        problem,
                    }
                });
            self.files.insert(id, record);
        }
        self.dirs.sort();
        Ok(())
    }
    fn handle(&mut self, req: NoteRequest, app: Option<&AppHandle>) -> Result<Value, String> {
        self.apply(req, app, &mut None)
    }

    fn apply(
        &mut self,
        req: NoteRequest,
        app: Option<&AppHandle>,
        undo: &mut Option<NoteUndo>,
    ) -> Result<serde_json::Value, String> {
        use serde_json::json;
        check(&self.root, &self.root)?;
        let notebook = digest(self.root.as_os_str().as_encoded_bytes());
        if let NoteRequest::Search { query, refresh } = req {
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
                        "id": id, "path": entry.relative, "tags": entry.tags, "revision": entry.revision,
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
                json!({"notebook":notebook,"items":items,"folders":self.dirs,
                "tags":tags.into_values().collect::<Vec<_>>(),"warning":self.warning,"watching":self.watcher.is_some()}),
            );
        }
        if let NoteRequest::CreateFolder {
            notebook,
            parent,
            name,
        } = req
        {
            self.validate_folder(&notebook, &parent)?;
            let relative = Path::new(&parent).join(valid_name(&name)?);
            fs::create_dir(self.root.join(&relative)).map_err(err)?;
            return Ok(json!(relative));
        }
        if let NoteRequest::Create {
            folder,
            title,
            body,
            notebook,
            ..
        }
        | NoteRequest::CreateDocument {
            folder,
            title,
            body,
            notebook,
            ..
        } = &req
        {
            self.validate_folder(notebook, folder)?;
            let path = destination(&self.root, folder, title)?;
            if let NoteRequest::CreateDocument { tags, header, .. } = &req {
                let text = Document::parse(header)?.render(tags, body)?;
                write(&self.root, &path, &text, None)?;
                *undo = Some(NoteUndo::new(&path, &text, None));
            } else {
                write(&self.root, &path, body, None)?;
            }
            return Ok(json!(digest(path.as_os_str().as_encoded_bytes())));
        }
        let id = match &req {
            NoteRequest::Read { id }
            | NoteRequest::ReadDocument { id }
            | NoteRequest::MoveDocument { id, .. }
            | NoteRequest::UpdateDocument { id, .. }
            | NoteRequest::Save { id, .. }
            | NoteRequest::Rename { id, .. }
            | NoteRequest::Trash { id, .. }
            | NoteRequest::Open { id, .. } => id,
            _ => unreachable!(),
        };
        let e = self.files.get(id).ok_or(CONFLICT)?;
        let path = self.root.join(&e.relative);
        if let NoteRequest::Open { reveal, .. } = req {
            check(&self.root, &path)?;
            let opener = app.ok_or("No window")?.opener();
            if reveal {
                opener.reveal_item_in_dir(&path).map_err(err)?
            } else {
                opener
                    .open_path(path.to_str().ok_or("Invalid path")?, None::<&str>)
                    .map_err(err)?
            }
            return Ok(json!(null));
        }
        let content = read(&self.root, &path).map_err(|e| {
            if matches!(
                req,
                NoteRequest::Read { .. } | NoteRequest::ReadDocument { .. }
            ) {
                e
            } else {
                CONFLICT.into()
            }
        })?;
        let rev = digest(content.as_bytes());
        match req {
            NoteRequest::Read { .. } => {
                return Ok(json!({"body":content.trim_start_matches('\u{feff}'),"revision":rev}))
            }
            NoteRequest::ReadDocument { .. } => {
                let doc = Document::parse(&content)?;
                return Ok(
                    json!({"body":doc.body,"header":doc.header,"tags":doc.tags,"revision":rev}),
                );
            }
            NoteRequest::MoveDocument {
                notebook,
                folder,
                revision,
                ..
            } if revision == rev => {
                self.validate_folder(&notebook, &folder)?;
                let to = self
                    .root
                    .join(folder)
                    .join(path.file_name().ok_or(CONFLICT)?);
                if to != path {
                    if fs::symlink_metadata(&to).is_ok() {
                        return Err("A file with this name already exists in that folder.".into());
                    }
                    // A move must never serialize the editor draft or normalize the file.
                    move_document(&self.root, &path, &to, &rev, &content)?;
                }
                return Ok(json!(digest(to.as_os_str().as_encoded_bytes())));
            }
            NoteRequest::UpdateDocument {
                revision,
                notebook,
                folder,
                title,
                tags,
                body,
                ..
            } if revision == rev => {
                self.validate_folder(&notebook, &folder)?;
                let to = destination(&self.root, &folder, &title)?;
                let rendered = Document::parse(&content)?.render(&tags, &body)?;
                let text = preserve_format(&rendered, &content);
                move_document(&self.root, &path, &to, &rev, &text)?;
                *undo = Some(NoteUndo::new(
                    &to,
                    &text,
                    Some((e.relative.clone(), content)),
                ));
                return Ok(json!(digest(to.as_os_str().as_encoded_bytes())));
            }
            NoteRequest::Save { revision, body, .. } if revision == rev => {
                write(
                    &self.root,
                    &path,
                    &preserve_format(&body, &content),
                    Some(&rev),
                )?;
            }
            NoteRequest::Rename {
                revision, title, ..
            } if revision == rev => {
                let folder = Path::new(&e.relative)
                    .parent()
                    .and_then(Path::to_str)
                    .ok_or("Missing folder")?;
                let to = destination(&self.root, folder, &title)?;
                if to != path {
                    fs::hard_link(&path, &to).map_err(err)?;
                    fs::remove_file(&path).map_err(err)?;
                }
                return Ok(json!(digest(to.as_os_str().as_encoded_bytes())));
            }
            NoteRequest::Trash { revision, .. } if revision == rev => {
                trash::delete(path).map_err(err)?
            }
            _ => return Err(CONFLICT.into()),
        }
        Ok(json!(null))
    }
}
#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NoteRequest {
    ReadDocument {
        id: String,
    },
    CreateFolder {
        notebook: String,
        parent: String,
        name: String,
    },
    CreateDocument {
        notebook: String,
        folder: String,
        title: String,
        body: String,
        tags: Vec<String>,
        header: String,
    },
    MoveDocument {
        notebook: String,
        id: String,
        revision: String,
        folder: String,
    },
    UpdateDocument {
        notebook: String,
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
    Read {
        id: String,
    },
    Create {
        notebook: String,
        folder: String,
        title: String,
        body: String,
    },
    Save {
        id: String,
        revision: String,
        body: String,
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
fn with_notebook<T>(
    app: &AppHandle,
    plugin_id: &str,
    session: u32,
    operation: impl FnOnce(&mut Notebook) -> Result<T, String>,
) -> Result<Option<T>, String> {
    let index = app.state::<Index>();
    let state = app.state::<Notebooks>();
    let mut all = state.0.lock().unwrap();
    let root: Option<String> = index
        .db
        .lock()
        .unwrap()
        .0
        .query_row(
            "SELECT root FROM note_grants WHERE plugin=?1 AND fingerprint=?2",
            rusqlite::params![plugin_id, session],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    require_plugin_permission(
        &app.state::<Registry>(),
        plugin_id,
        session,
        PluginPermission::NotesFolder,
    )?;
    let Some(root) = root else { return Ok(None) };
    if all
        .get(plugin_id)
        .is_some_and(|book| book.root != Path::new(&root))
    {
        all.remove(plugin_id);
    }
    let book = all.entry(plugin_id.to_owned()).or_insert_with(|| {
        let mut book = Notebook::new(root.into());
        book.watch(app.clone(), plugin_id.to_owned());
        book
    });
    operation(book).map(Some)
}

// Reuse the authorized notebook, including its watcher. Never put body text,
// paths, draft recovery records or tags in a desktop worker's input.
pub(super) fn widget_index(app: &AppHandle, plugin: &str, session: u32) -> Result<String, String> {
    let index = with_notebook(app, plugin, session, |book| {
        if book.watcher.is_none() || book.stale.load(Ordering::Acquire) {
            book.scan()?;
        }
        let keys = app
            .state::<Index>()
            .db
            .lock()
            .unwrap()
            .plugin_kv_list(plugin)
            .map_err(err)?;
        let pins = keys
            .iter()
            .filter_map(|k| k.strip_prefix(PIN_PREFIX))
            .collect();
        Ok(book.widget_items(&pins))
    })?;
    Ok(index
        .unwrap_or_else(|| json!({"connected": false, "watching": false, "items": []}))
        .to_string())
}

impl Notebook {
    fn widget_items(&self, pins: &HashSet<&str>) -> Value {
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
                "pinned": pins.contains(id.as_str())
            }))
        }).collect();
        json!({"connected": true, "watching": self.watcher.is_some(), "items": items})
    }

    fn matches(&self, query: &str) -> Vec<(&String, &Entry)> {
        let query = query.to_lowercase();
        let mut files: Vec<_> = self
            .files
            .iter()
            .filter(|(_, e)| {
                let path = e.relative.to_lowercase();
                path == query
                    || query.split_whitespace().all(|term| {
                        if let Some(tag) = term.strip_prefix('#').filter(|v| !v.is_empty()) {
                            return e
                                .tags
                                .iter()
                                .any(|value| value.to_lowercase().contains(tag));
                        }
                        path.contains(term)
                            || e.search.contains(term)
                            || e.tags.iter().any(|tag| tag.to_lowercase().contains(term))
                    })
            })
            .collect();
        files.sort_by_key(|(_, e)| std::cmp::Reverse(e.modified));
        files
    }
}

// Folder operations are available only through reviewed agent tickets. Inspect
// the entire subtree, including files omitted by the Markdown search index.
fn inspect_tree(root: &Path, folder: &Path) -> Result<Value, String> {
    if folder == root || !folder.is_dir() {
        return Err("Choose a notes subfolder.".into());
    }
    check(root, folder)?;
    let mut items = vec![];
    let mut fingerprint = Sha256::new();
    for entry in walkdir::WalkDir::new(folder)
        .follow_links(false)
        .sort_by_file_name()
    {
        let entry = entry.map_err(err)?;
        let path = entry.path();
        check(root, path)?;
        let relative = path
            .strip_prefix(root)
            .map_err(err)?
            .to_str()
            .ok_or(CONFLICT)?;
        fingerprint.update(relative.as_bytes());
        fingerprint.update([0]);
        if entry.file_type().is_dir() {
            continue;
        }
        if !entry.file_type().is_file() || !markdown(path) {
            return Err("This folder contains files other than notes.".into());
        }
        fingerprint.update(Sha256::digest(read(root, path)?.as_bytes()));
        items.push(relative.to_owned());
        if items.len() > 1000 {
            return Err("Choose a smaller group to review.".into());
        }
    }
    Ok(json!({"items":items,"revision":format!("{:x}",fingerprint.finalize())}))
}

pub(super) fn agent_folder(
    app: &AppHandle,
    id: &str,
    session: u32,
    op: &Value,
    commit: bool,
) -> Result<Value, String> {
    let field = |k: &str| op[k].as_str().ok_or(CONFLICT);
    let result = with_notebook(app, id, session, |book| {
        book.scan()?;
        let folder = field("folder")?;
        book.validate_folder(field("notebook")?, folder)?;
        let from = book.root.join(folder);
        let snapshot = inspect_tree(&book.root, &from)?;
        if !commit {
            return Ok(snapshot);
        }
        if op["revision"] != snapshot["revision"] {
            return Err(CONFLICT.into());
        }
        let mut pins = Vec::new();
        match field("action")? {
            "trash" => {
                for item in snapshot["items"].as_array().unwrap() {
                    pins.push((book.root.join(item.as_str().unwrap()), None));
                }
                trash::delete(from).map_err(err)?
            }
            "move" => {
                book.validate_folder(field("notebook")?, field("parent")?)?;
                let to = book
                    .root
                    .join(field("parent")?)
                    .join(valid_name(field("name")?)?);
                if to.starts_with(&from) || fs::symlink_metadata(&to).is_ok() {
                    return Err("Choose a new, unused destination outside this folder.".into());
                }
                for item in snapshot["items"].as_array().unwrap() {
                    let path = book.root.join(item.as_str().unwrap());
                    let next = to.join(path.strip_prefix(&from).map_err(err)?);
                    pins.push((path, Some(next)));
                }
                fs::rename(from, to).map_err(err)?
            }
            _ => return Err(CONFLICT.into()),
        }
        book.stale.store(true, Ordering::Release);
        let mut documents = json!({});
        for (from, to) in pins {
            let old = digest(from.as_os_str().as_encoded_bytes());
            let new = to.map(|p| digest(p.as_os_str().as_encoded_bytes()));
            transfer_pin(app, id, &old, new.as_deref());
            documents[old] = json!(new);
        }
        let change = agent::data_changed(app, id, session, documents, &Value::Null);
        notify_views(app, id);
        Ok(change)
    })?;
    result.ok_or("Reconnect your notes folder.".into())
}

fn transfer_pin(app: &AppHandle, plugin: &str, old: &str, new: Option<&str>) {
    if Some(old) == new {
        return;
    }
    let db = app.state::<Index>();
    let db = db.db.lock().unwrap();
    let key = format!("{PIN_PREFIX}{old}");
    if let Ok(Some(value)) = db.plugin_kv_get(plugin, &key) {
        if let Some(id) = new {
            if db
                .plugin_kv_set(plugin, &format!("{PIN_PREFIX}{id}"), &value)
                .is_err()
            {
                return;
            }
        }
        let _ = db.plugin_kv_remove(plugin, &key);
    }
}

// Inverses never enter the plugin protocol. Keep exact bytes, including
// unknown front matter, line endings and BOM, until undo or session disposal.
pub(super) struct NoteUndo {
    id: String,
    revision: String,
    original: Option<(String, String)>,
}
impl NoteUndo {
    fn new(path: &Path, text: &str, original: Option<(String, String)>) -> Self {
        Self {
            id: digest(path.as_os_str().as_encoded_bytes()),
            revision: digest(text.as_bytes()),
            original,
        }
    }
    fn restore(self, book: &mut Notebook) -> Result<Value, String> {
        let Some((relative, text)) = self.original else {
            return book.handle(
                NoteRequest::Trash {
                    id: self.id,
                    revision: self.revision,
                },
                None,
            );
        };
        let path = book
            .root
            .join(&book.files.get(&self.id).ok_or(CONFLICT)?.relative);
        let to = book.root.join(relative);
        if digest(read(&book.root, &path)?.as_bytes()) != self.revision {
            return Err(CONFLICT.into());
        }
        move_document(&book.root, &path, &to, &self.revision, &text)?;
        Ok(json!(digest(to.as_os_str().as_encoded_bytes())))
    }
    pub(super) fn run(self, app: &AppHandle, id: &str, session: u32) -> Result<Value, String> {
        let old = self.id.clone();
        let result = with_notebook(app, id, session, |book| {
            book.scan()?;
            book.stale.store(true, Ordering::Release);
            self.restore(book)
        })?
        .ok_or(CONFLICT)?;
        Ok(notify_write(app, id, session, Some(old), result))
    }
}

pub(super) fn agent_write(
    app: &AppHandle,
    id: &str,
    session: u32,
    value: Value,
) -> Result<(Option<NoteUndo>, Value), String> {
    let request: NoteRequest = serde_json::from_value(value).map_err(err)?;
    let old = match &request {
        NoteRequest::UpdateDocument { id, .. } | NoteRequest::Trash { id, .. } => Some(id.clone()),
        NoteRequest::CreateDocument { .. } | NoteRequest::CreateFolder { .. } => None,
        _ => return Err("Unsupported change.".into()),
    };
    let mut undo = None;
    let result = with_notebook(app, id, session, |book| {
        book.scan()?;
        book.stale.store(true, Ordering::Release);
        book.apply(request, Some(app), &mut undo)
    })?
    .ok_or("Reconnect your notes folder.")?;
    let change = if old.is_none() && undo.is_none() {
        // Folder creation returns a relative path, never a document ID.
        let change = agent::data_changed(app, id, session, json!({}), &Value::Null);
        notify_views(app, id);
        change
    } else {
        notify_write(app, id, session, old, result)
    };
    Ok((undo, change))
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
        transfer_pin(app, id, old, result.as_str());
        documents[old] = result.clone();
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
pub async fn plugin_notes(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    request: NoteRequest,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let search = matches!(request, NoteRequest::Search { .. });
        let writing = !matches!(
            request,
            NoteRequest::Search { .. }
                | NoteRequest::Read { .. }
                | NoteRequest::ReadDocument { .. }
                | NoteRequest::Open { .. }
        );
        let previous = match &request {
            NoteRequest::MoveDocument { id, .. }
            | NoteRequest::UpdateDocument { id, .. }
            | NoteRequest::Rename { id, .. }
            | NoteRequest::Trash { id, .. } => Some(id.clone()),
            _ => None,
        };
        let result = with_notebook(&app, &plugin_id, session, |book| {
            if writing {
                book.stale.store(true, Ordering::Release);
            }
            book.handle(request, Some(&app))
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
            None => Err("Reconnect your notes folder.".into()),
        }
    })
    .await
    .map_err(err)?
}
#[tauri::command]
#[specta::specta]
pub async fn notes_folder(
    window: WebviewWindow,
    plugin_id: String,
    action: String,
) -> Result<Option<String>, String> {
    let app = window.app_handle().clone();
    let registry = app.state::<Registry>();
    let (session, name) = {
        let cfg = registry.config.read().unwrap();
        let plugin = cfg
            .plugins
            .iter()
            .find(|p| p.manifest.id == plugin_id && p.has_permission(PluginPermission::NotesFolder))
            .ok_or("Notes plugin unavailable.")?;
        (plugin.fingerprint, plugin.manifest.name.clone())
    };
    let index = app.state::<Index>();
    if action == "status" {
        return index
            .db
            .lock()
            .unwrap()
            .0
            .query_row(
                "SELECT root FROM note_grants WHERE plugin=?1",
                [plugin_id],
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
                .set_title(format!(
                    "Allow {name} to manage Markdown files and create subfolders here"
                ))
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
            return Err("Select a specific notes folder.".into());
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
                "INSERT OR REPLACE INTO note_grants VALUES (?1,?2,?3)",
                rusqlite::params![plugin_id, root, session],
            )
            .map_err(err)?;
        } else {
            db.0.execute("DELETE FROM note_grants WHERE plugin=?1", [&plugin_id])
                .map_err(err)?;
        }
    }
    refresh_grants(&app, &plugin_id);
    Ok(selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reviewed_folders_cover_the_entire_subtree() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let group = root.join("group");
        fs::create_dir_all(group.join("nested")).unwrap();
        let file = group.join("nested/plan.md");
        fs::write(&file, "one").unwrap();
        let snapshot = inspect_tree(&root, &group).unwrap();
        assert_eq!(snapshot["items"].as_array().unwrap().len(), 1);
        fs::write(&file, "two").unwrap();
        assert_ne!(inspect_tree(&root, &group).unwrap(), snapshot);
        assert!(inspect_tree(&root, &root).is_err());
        fs::write(group.join("photo.png"), "image").unwrap();
        assert!(inspect_tree(&root, &group).is_err());
    }

    #[test]
    fn widget_index_exposes_only_readable_titles_and_pin_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join("private")).unwrap();
        let path = root.join("private/Plan.md");
        fs::write(&path, "---\ntags: [confidential]\n---\nBody").unwrap();
        fs::write(root.join("Bad.markdown"), [0xff]).unwrap();
        let mut book = Notebook::new(root);
        book.scan().unwrap();
        let id = digest(path.as_os_str().as_encoded_bytes());
        let index = book.widget_items(&HashSet::from([id.as_str()]));
        assert_eq!(index["items"].as_array().unwrap().len(), 1);
        let item = &index["items"][0];
        assert_eq!(item.as_object().unwrap().len(), 4);
        assert_eq!(item["id"], id);
        assert_eq!(item["title"], "Plan");
        assert_eq!(item["pinned"], true);
        assert!(item["modified"].is_u64());
    }

    #[test]
    fn notebook_search_matches_nested_notes_and_refreshes_tags_and_body() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        fs::create_dir(root.join("projects")).unwrap();
        fs::write(
            root.join("projects/Plan.md"),
            "---\ntags: [launch, Q4]\n---\nMilestone",
        )
        .unwrap();
        fs::write(root.join("Other.markdown"), "plan").unwrap();
        let mut book = Notebook::new(root.clone());
        book.scan().unwrap();
        assert_eq!(book.matches("PLAN").len(), 2);
        assert_eq!(book.matches("projects #LAUNCH milestone").len(), 1);
        assert!(book.matches("#milestone").is_empty());
        assert_eq!(
            Path::new(&book.matches("projects milestone")[0].1.relative),
            Path::new("projects/Plan.md")
        );
        fs::write(root.join("projects/Plan.md"), "Updated budget").unwrap();
        book.scan().unwrap();
        assert!(book.matches("milestone").is_empty());
        assert!(book.matches("#launch").is_empty());
        assert_eq!(book.matches("budget").len(), 1);
    }

    #[test]
    fn move_preserves_exact_bytes_and_checks_source_and_destination() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let path = root.join("Plan.MARKDOWN");
        let text = "\u{feff}---\r\n# custom\r\ntags: [work]\r\n---\r\nBody\n";
        fs::write(&path, text).unwrap();
        fs::create_dir_all(root.join("Work/Team")).unwrap();
        let mut book = Notebook::new(root.clone());
        book.scan().unwrap();
        let id = digest(path.as_os_str().as_encoded_bytes());
        let request = |id: &str, folder: &str| NoteRequest::MoveDocument {
            notebook: digest(root.as_os_str().as_encoded_bytes()),
            id: id.into(),
            folder: folder.into(),
            revision: digest(text.as_bytes()),
        };
        let dir = Path::new("Work").join("Team");
        let group = dir.to_str().unwrap();
        let target = root.join(group).join("Plan.MARKDOWN");
        assert!(book.handle(request(&id, ".."), None).is_err());
        fs::write(&path, "external").unwrap();
        assert!(book.handle(request(&id, group), None).is_err());
        fs::write(&path, text).unwrap();
        fs::write(&target, "occupied").unwrap();
        assert!(book.handle(request(&id, group), None).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "occupied");
        fs::remove_file(&target).unwrap();
        let next = book.handle(request(&id, group), None).unwrap();
        assert!(!path.exists());
        assert_eq!(fs::read_to_string(&target).unwrap(), text);
        book.scan().unwrap();
        assert_eq!(
            book.handle(request(next.as_str().unwrap(), ""), None)
                .unwrap(),
            id
        );
        assert_eq!(fs::read_to_string(path).unwrap(), text);
    }

    #[test]
    fn organize_documents_without_overwriting_files_or_losing_metadata() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let mut book = Notebook::new(root.clone());
        let notebook = digest(root.as_os_str().as_encoded_bytes());
        let create = |parent: &str, name: &str| NoteRequest::CreateFolder {
            notebook: notebook.clone(),
            parent: parent.into(),
            name: name.into(),
        };
        book.scan().unwrap();
        for (parent, name) in [("", "../escape"), ("", "."), ("..", "child"), ("", "x/y")] {
            assert!(book.handle(create(parent, name), None).is_err());
        }
        book.handle(create("", "Work"), None).unwrap();
        book.scan().unwrap();
        let group = book.handle(create("Work", "Team"), None).unwrap();
        let folder = group.as_str().unwrap();
        let original = root.join("Plan.MARKDOWN");
        let content =
            "\u{feff}---\r\n# Keep me\r\npriority: 2\r\ntags:\r\n  - old\r\n---\r\nBody\r\n";
        fs::write(&original, content).unwrap();
        book.scan().unwrap();
        let id = book.matches("old")[0].0.clone();
        let doc = book
            .handle(NoteRequest::ReadDocument { id: id.clone() }, None)
            .unwrap();
        assert_eq!(doc["body"], "Body\r\n");
        assert_eq!(doc["tags"][0], "old");
        let duplicate = || NoteRequest::CreateDocument {
            notebook: notebook.clone(),
            folder: folder.into(),
            title: "Plan.MARKDOWN".into(),
            tags: vec!["other".into()],
            header: String::new(),
            body: "Other".into(),
        };
        book.handle(duplicate(), None).unwrap();
        let update = |title: &str| NoteRequest::UpdateDocument {
            notebook: notebook.clone(),
            folder: folder.into(),
            title: title.into(),
            tags: vec![" Team ".into(), "team".into(), "#release".into()],
            id: id.clone(),
            revision: doc["revision"].as_str().unwrap().into(),
            body: "Next\n".into(),
        };
        assert!(book.handle(update("Plan.MARKDOWN"), None).is_err());
        assert_eq!(fs::read_to_string(&original).unwrap(), content);
        fs::write(&original, "External").unwrap();
        assert!(book.handle(update("New.MARKDOWN"), None).is_err());
        fs::write(&original, content).unwrap();
        let mut undo = None;
        let moved = book.apply(update("New.MARKDOWN"), None, &mut undo).unwrap();
        assert!(!original.exists());
        assert_ne!(id, moved);
        assert_eq!(fs::read_to_string(root.join(folder).join("New.MARKDOWN")).unwrap(),
            "\u{feff}---\r\n# Keep me\r\npriority: 2\r\ntags: [\"Team\",\"release\"]\r\n---\r\nNext\r\n");
        book.scan().unwrap();
        assert_eq!(
            book.matches("work #team next")[0].0,
            moved.as_str().unwrap()
        );
        assert_eq!(book.matches("#other").len(), 1);
        undo.unwrap().restore(&mut book).unwrap();
        assert_eq!(fs::read_to_string(&original).unwrap(), content);
        book.scan().unwrap();
        let mut undo = None;
        book.apply(update("New.MARKDOWN"), None, &mut undo).unwrap();
        book.scan().unwrap();
        let edited = root.join(folder).join("New.MARKDOWN");
        fs::write(&edited, "Changed outside Beam").unwrap();
        assert!(undo.unwrap().restore(&mut book).is_err());
        assert_eq!(fs::read_to_string(edited).unwrap(), "Changed outside Beam");
        assert!(!original.exists());
    }

    #[test]
    fn front_matter_is_optional_and_invalid_yaml_is_never_rewritten() {
        let plain = Document::parse("Body").unwrap();
        assert_eq!(plain.render(&[], plain.body).unwrap(), "Body");
        let tagged = plain
            .render(&["a: b".into(), "true".into()], plain.body)
            .unwrap();
        let doc = Document::parse(&tagged).unwrap();
        assert_eq!(doc.tags, ["a: b", "true"]);
        assert_eq!(doc.render(&[], doc.body).unwrap(), "Body");
        assert!(Document::parse("---\ntags: [oops\n---\nBody").is_err());
        assert!(Document::parse("---\ntags: {key: value}\n---\nBody").is_err());
        let nested = Document::parse("---\nother:\n  tags: [keep]\ntags: [old]\n---\nx").unwrap();
        assert_eq!(
            nested.render(&[], "x").unwrap(),
            "---\nother:\n  tags: [keep]\n---\nx"
        );
    }

    #[test]
    fn scan_search_save_and_detect_conflicts() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        fs::create_dir(root.join("sub")).unwrap();
        let path = root.join("sub/meeting.MARKDOWN");
        fs::write(&path, "\u{feff}Before\r\n").unwrap();
        fs::write(root.join("before.txt"), "Before").unwrap();
        let mut book = Notebook::new(root);
        let result = book
            .handle(
                NoteRequest::Search {
                    query: "meeting before".into(),
                    refresh: true,
                },
                None,
            )
            .unwrap();
        assert_eq!(result["items"].as_array().unwrap().len(), 1);
        let id = result["items"][0]["id"].as_str().unwrap().to_owned();
        let read = book
            .handle(NoteRequest::Read { id: id.clone() }, None)
            .unwrap();
        let revision = read["revision"].as_str().unwrap().to_owned();
        let save = || NoteRequest::Save {
            id: id.clone(),
            revision: revision.clone(),
            body: "Edited\n".into(),
        };
        book.handle(save(), None).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "\u{feff}Edited\r\n");
        fs::write(&path, "External").unwrap();
        assert_eq!(book.handle(save(), None).unwrap_err(), CONFLICT);
        assert!(write(&book.root, &path, "duplicate", None).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "External");
        assert!(destination(&book.root, "", "../escape").is_err());
    }
    #[cfg(unix)]
    #[test]
    fn skip_linked_files_and_directories() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let directory = root.join("notes");
        fs::create_dir(&directory).unwrap();
        let outside = root.join("outside.md");
        fs::write(&outside, "secret").unwrap();
        std::os::unix::fs::symlink(&outside, directory.join("alias.md")).unwrap();
        std::os::unix::fs::symlink(&root, directory.join("linked")).unwrap();
        let mut book = Notebook::new(directory);
        book.scan().unwrap();
        assert!(book.files.is_empty());
        assert!(destination(&book.root, "linked", "file").is_err());
    }
}
