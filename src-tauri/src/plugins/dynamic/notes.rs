mod frontmatter;
use super::super::{CommandAction, LauncherResponse, Outcome, PluginSearchResult};
use super::*;
use crate::core::search::MatchTier;
use crate::error_message as err;
use frontmatter::Document;
use rusqlite::OptionalExtension;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::sync::{atomic::AtomicBool, Arc};

const LIMIT: u64 = 256 * 1024;
const CONFLICT: &str = "The file changed outside Beam. Reload it or save a copy.";
fn markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("md") || s.eq_ignore_ascii_case("markdown"))
}
pub fn refresh_grants(app: &AppHandle, plugin_id: &str) {
    app.state::<Notebooks>().0.lock().unwrap().remove(plugin_id);
    let _ = app.emit("launcher://index-updated", ());
    let _ = app.emit("beam://notes-changed", ());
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
    fn watch(&mut self, app: AppHandle) {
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
                    let _ = app.emit("beam://notes-changed", ());
                    let _ = app.emit("launcher://index-updated", ());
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
                    let (search, tags, metadata_error, problem) = match read(&self.root, path) {
                        Ok(text) => match Document::parse(&text) {
                            Ok(doc) => (doc.body.to_lowercase(), doc.tags, None, None),
                            Err(error) => (text.to_lowercase(), vec![], Some(error), None),
                        },
                        Err(e) => (String::new(), vec![], None, Some(e)),
                    };
                    Entry {
                        relative: relative.to_owned(),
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
    fn handle(
        &mut self,
        req: NoteRequest,
        app: Option<&AppHandle>,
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
                        "id": id, "path": entry.relative, "tags": entry.tags,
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
            } else {
                write(&self.root, &path, body, None)?;
            }
            return Ok(json!(digest(path.as_os_str().as_encoded_bytes())));
        }
        let id = match &req {
            NoteRequest::Read { id }
            | NoteRequest::ReadDocument { id }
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
        book.watch(app.clone());
        book
    });
    operation(book).map(Some)
}

pub(crate) const CONTENT_RESULT_PREFIX: &str = "content/";

impl Notebook {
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

    fn launcher_rows(
        &self,
        plugin: &DynamicPlugin,
        query: &str,
    ) -> Vec<(PathBuf, PluginSearchResult)> {
        let Some(provider) = &plugin.manifest.search_provider else {
            return vec![];
        };
        let term = query.to_lowercase();
        let mut files: Vec<_> = self
            .matches(query)
            .into_iter()
            .map(|(id, entry)| {
                let path = Path::new(&entry.relative);
                let title = path.file_stem().unwrap_or_default().to_string_lossy();
                let name = title.to_lowercase();
                let filename = path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_lowercase();
                let tier = if name == term || filename == term {
                    MatchTier::Exact
                } else if filename.starts_with(&term) {
                    MatchTier::Prefix
                } else if name.contains(&term) {
                    MatchTier::Substring
                } else {
                    MatchTier::Path
                };
                (tier, id, entry, title)
            })
            .collect();
        files.sort_by_key(|(tier, ..)| std::cmp::Reverse(*tier));
        files
            .into_iter()
            .take(8)
            .map(|(match_tier, id, entry, title)| {
                let path = Path::new(&entry.relative);
                let row = PluginSearchResult {
                    id: format!("{CONTENT_RESULT_PREFIX}{}/{id}", plugin.id()),
                    plugin: plugin.id().into(),
                    group: plugin.name().into(),
                    item_label: provider.item_label.clone(),
                    name: title.into_owned(),
                    match_tier,
                    icon: plugin.icon().into(),
                    subtitle: if provider.show_metadata {
                        let folder = path
                            .parent()
                            .and_then(Path::to_str)
                            .filter(|v| !v.is_empty())
                            .unwrap_or("Ungrouped");
                        std::iter::once(folder.to_owned())
                            .chain(entry.tags.iter().map(|tag| format!("#{tag}")))
                            .collect::<Vec<_>>()
                            .join(" · ")
                    } else {
                        entry.relative.clone()
                    },
                    version: plugin.fingerprint,
                    actions: vec![CommandAction {
                        id: "run".into(),
                        label: provider.action_label.clone(),
                    }],
                };
                (self.root.join(path), row)
            })
            .collect()
    }
}

fn note_results(
    app: &AppHandle,
    query: &str,
    scope: SearchScope,
) -> Vec<(PathBuf, PluginSearchResult)> {
    if query.is_empty() || !matches!(scope, SearchScope::All | SearchScope::Files) {
        return vec![];
    }
    let providers: Vec<_> = {
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        config
            .plugins
            .iter()
            .filter(|plugin| config.enabled(*plugin) && plugin.manifest.search_provider.is_some())
            .cloned()
            .collect()
    };
    providers
        .into_iter()
        .flat_map(|plugin| {
            with_notebook(app, plugin.id(), plugin.fingerprint, |book| {
                check(&book.root, &book.root)?;
                if book.stale.load(Ordering::Acquire) || book.watcher.is_none() {
                    book.scan()?
                }
                Ok(book.launcher_rows(&plugin, query))
            })
            .ok()
            .flatten()
            .unwrap_or_default()
        })
        .collect()
}

pub(crate) fn append_note_results(
    app: &AppHandle,
    query: &str,
    scope: SearchScope,
    result: &mut LauncherResponse,
) {
    let mut notes = note_results(app, query, scope);
    if notes.is_empty() {
        return;
    }
    // Keep folder-qualified and full-path matches when a provider takes over the row.
    result.indexed.items.retain(|item| {
        if let Some((_, row)) = notes
            .iter_mut()
            .find(|(path, _)| Path::new(&item.path) == path)
        {
            row.match_tier = row.match_tier.max(item.match_tier);
            return false;
        }
        true
    });
    result
        .plugin_results
        .extend(notes.into_iter().map(|(_, row)| row));
}

pub(crate) fn open_note_result(app: &AppHandle, request: &Invocation) -> Result<Outcome, String> {
    let (path, row) = note_results(app, request.query.trim(), request.scope)
        .into_iter()
        .find(|(_, row)| {
            row.id == request.id && row.version == request.version && request.action == "run"
        })
        .ok_or("Note changed or unavailable. Search again.")?;
    let argument = with_notebook(app, &row.plugin, row.version, |book| {
        path.strip_prefix(&book.root)
            .ok()
            .and_then(Path::to_str)
            .map(str::to_owned)
            .ok_or_else(|| CONFLICT.into())
    })?
    .ok_or(CONFLICT)?;
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    let provider = config
        .plugins
        .iter()
        .find(|p| p.id() == row.plugin && p.fingerprint == row.version && config.enabled(*p))
        .and_then(|p| p.manifest.search_provider.as_ref())
        .ok_or("Search provider unavailable.")?;
    Ok(Outcome::OpenView {
        plugin_id: row.plugin,
        command_id: provider.command_id.clone(),
        title: row.name,
        icon: row.icon,
        argument: Some(argument),
    })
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
        let result = with_notebook(&app, &plugin_id, session, |book| {
            if !matches!(
                request,
                NoteRequest::Search { .. }
                    | NoteRequest::Read { .. }
                    | NoteRequest::ReadDocument { .. }
                    | NoteRequest::Open { .. }
            ) {
                book.stale.store(true, Ordering::Release);
            }
            book.handle(request, Some(&app))
        })?;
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
    fn launcher_matches_nested_notes_by_title_and_body_after_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let plugin_dir = root.join("fixture");
        super::super::tests::write_sample_plugin(
            &plugin_dir,
            "fixture",
            "Example",
            "dist/index.js",
        );
        let manifest_path = plugin_dir.join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        manifest["searchProvider"] = serde_json::json!({"source":"markdown","showMetadata":true,"commandId":"list","itemLabel":"Page","actionLabel":"Read"});
        fs::write(&manifest_path, manifest.to_string()).unwrap();
        assert!(load_plugin_dir(&plugin_dir, PluginSource::User).is_err());
        manifest["permissions"] = serde_json::json!(["notes:folder"]);
        fs::write(&manifest_path, manifest.to_string()).unwrap();
        let plugin = load_plugin_dir(&plugin_dir, PluginSource::User).unwrap();
        fs::create_dir(root.join("projects")).unwrap();
        fs::write(
            root.join("projects/Plan.md"),
            "---\ntags: [launch, Q4]\n---\nMilestone",
        )
        .unwrap();
        fs::write(root.join("Other.markdown"), "plan").unwrap();
        let mut book = Notebook::new(root.clone());
        book.scan().unwrap();
        let rows = book.launcher_rows(&plugin, "PLAN");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].1.name, "Plan");
        assert_eq!(rows[0].1.match_tier, MatchTier::Exact);
        assert_eq!(
            book.launcher_rows(&plugin, "plan.m")[0].1.match_tier,
            MatchTier::Prefix
        );
        assert_eq!(
            book.launcher_rows(&plugin, "plan.md")[0].1.match_tier,
            MatchTier::Exact
        );
        assert_eq!(rows[0].1.group, "Example");
        assert_eq!(rows[0].1.subtitle, "projects · #launch · #Q4");
        assert_eq!(rows[1].1.subtitle, "Ungrouped");
        assert_eq!(
            book.launcher_rows(&plugin, "projects #LAUNCH milestone")
                .len(),
            1
        );
        assert!(book.launcher_rows(&plugin, "#milestone").is_empty());
        assert_eq!(rows[0].1.item_label, "Page");
        assert!(rows[0].1.id.starts_with("content/fixture/"));
        assert_eq!(rows[0].1.version, plugin.fingerprint);
        assert_eq!(
            book.launcher_rows(&plugin, "projects milestone")[0].0,
            root.join("projects/Plan.md")
        );
        fs::write(root.join("projects/Plan.md"), "Updated budget").unwrap();
        book.scan().unwrap();
        assert!(book.launcher_rows(&plugin, "milestone").is_empty());
        assert!(book.launcher_rows(&plugin, "#launch").is_empty());
        assert_eq!(book.launcher_rows(&plugin, "budget").len(), 1);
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
        let moved = book.handle(update("New.MARKDOWN"), None).unwrap();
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
