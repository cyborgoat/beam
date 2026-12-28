use super::*;

// Tools have a separate read path. A new command operation must never become
// available to a tool implicitly, even if both use the same workspace.
pub(in crate::plugins::dynamic) fn agent_read(
    app: &AppHandle,
    id: &str,
    session: u32,
    value: Value,
) -> Result<Value, String> {
    let request: WorkspaceRequest = serde_json::from_value(value).map_err(err)?;
    match &request {
        WorkspaceRequest::Search { query, .. } if query.chars().count() <= 512 => {}
        WorkspaceRequest::ReadDocument { .. } => {}
        _ => return Err("Unsupported tool read.".into()),
    }
    let search = matches!(request, WorkspaceRequest::Search { .. });
    match with_workspace(app, id, session, Access::ToolRead, |files| {
        files.handle(request, None)
    })? {
        Some(value) => Ok(value),
        None if search => Ok(Value::Null),
        None => Err("Reconnect your workspace folder.".into()),
    }
}

// Folder operations are available only through reviewed agent tickets. Inspect
// the entire subtree, including files omitted by the Markdown search index.
pub(super) fn inspect_tree(
    root: &Path,
    folder: &Path,
    grant: &WorkspaceSpec,
) -> Result<Value, String> {
    if folder == root || !folder.is_dir() {
        return Err("Choose a workspace subfolder.".into());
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
            return Err("This folder contains files other than Markdown.".into());
        }
        if !grant.allows(path) {
            return Err("This folder contains files outside the workspace grant.".into());
        }
        fingerprint.update(Sha256::digest(read(root, path)?.as_bytes()));
        items.push(relative.to_owned());
        if items.len() > 1000 {
            return Err("Choose a smaller folder to review.".into());
        }
    }
    Ok(json!({"items":items,"revision":format!("{:x}",fingerprint.finalize())}))
}

pub(in crate::plugins::dynamic) fn agent_folder(
    app: &AppHandle,
    id: &str,
    session: u32,
    op: &Value,
    commit: bool,
) -> Result<Value, String> {
    let field = |k: &str| op[k].as_str().ok_or(CONFLICT);
    let result = with_workspace(app, id, session, Access::ToolWrite, |files| {
        files.scan()?;
        let folder = field("folder")?;
        files.validate_folder(field("workspace")?, folder)?;
        let from = files.root.join(folder);
        let snapshot = inspect_tree(&files.root, &from, &files.scope)?;
        if !commit {
            return Ok(snapshot);
        }
        if op["revision"] != snapshot["revision"] {
            return Err(CONFLICT.into());
        }
        let mut moves = Vec::new();
        match field("action")? {
            "trash" => {
                for item in snapshot["items"].as_array().unwrap() {
                    moves.push((files.root.join(item.as_str().unwrap()), None));
                }
                trash::delete(from).map_err(err)?
            }
            "move" => {
                files.validate_folder(field("workspace")?, field("parent")?)?;
                let to = files
                    .root
                    .join(field("parent")?)
                    .join(valid_name(field("name")?)?);
                if to.starts_with(&from) || fs::symlink_metadata(&to).is_ok() {
                    return Err("Choose a new, unused destination outside this folder.".into());
                }
                for item in snapshot["items"].as_array().unwrap() {
                    let path = files.root.join(item.as_str().unwrap());
                    let next = to.join(path.strip_prefix(&from).map_err(err)?);
                    moves.push((path, Some(next)));
                }
                fs::rename(from, to).map_err(err)?
            }
            _ => return Err(CONFLICT.into()),
        }
        files.stale.store(true, Ordering::Release);
        let mut documents = json!({});
        for (from, to) in moves {
            let old = digest(from.as_os_str().as_encoded_bytes());
            let new = to.map(|p| digest(p.as_os_str().as_encoded_bytes()));
            documents[old] = json!(new);
        }
        update_flags(app, id, &documents);
        let change = agent::data_changed(app, id, session, documents, &Value::Null);
        notify_views(app, id);
        Ok(change)
    })?;
    result.ok_or("Reconnect your workspace folder.".into())
}

// Inverses never enter the plugin protocol. Keep exact bytes, including
// unknown front matter, line endings and BOM, until undo or session disposal.
pub(in crate::plugins::dynamic) struct WorkspaceUndo {
    id: String,
    revision: String,
    original: Option<(String, String)>,
}
impl WorkspaceUndo {
    pub(super) fn new(path: &Path, text: &str, original: Option<(String, String)>) -> Self {
        Self {
            id: digest(path.as_os_str().as_encoded_bytes()),
            revision: digest(text.as_bytes()),
            original,
        }
    }
    pub(super) fn restore(self, files: &mut Workspace) -> Result<Value, String> {
        let Some((relative, text)) = self.original else {
            return files.handle(
                WorkspaceRequest::Trash {
                    id: self.id,
                    revision: self.revision,
                },
                None,
            );
        };
        let path = files
            .root
            .join(&files.files.get(&self.id).ok_or(CONFLICT)?.relative);
        let to = files.root.join(relative);
        if digest(read(&files.root, &path)?.as_bytes()) != self.revision {
            return Err(CONFLICT.into());
        }
        move_document(&files.root, &path, &to, &self.revision, &text)?;
        Ok(json!(digest(to.as_os_str().as_encoded_bytes())))
    }
    pub(in crate::plugins::dynamic) fn run(
        self,
        app: &AppHandle,
        id: &str,
        session: u32,
    ) -> Result<Value, String> {
        let old = self.id.clone();
        let result = with_workspace(app, id, session, Access::ToolWrite, |files| {
            files.scan()?;
            let result = self.restore(files);
            files.stale.store(true, Ordering::Release);
            result
        })?
        .ok_or(CONFLICT)?;
        Ok(notify_write(app, id, session, Some(old), result))
    }
}

pub(in crate::plugins::dynamic) fn agent_write(
    app: &AppHandle,
    id: &str,
    session: u32,
    value: Value,
) -> Result<(Option<WorkspaceUndo>, Value), String> {
    let request: WorkspaceRequest = serde_json::from_value(value).map_err(err)?;
    let old = match &request {
        WorkspaceRequest::UpdateDocument { id, .. } | WorkspaceRequest::Trash { id, .. } => {
            Some(id.clone())
        }
        WorkspaceRequest::CreateDocument { .. } | WorkspaceRequest::CreateFolder { .. } => None,
        _ => return Err("Unsupported change.".into()),
    };
    let mut undo = None;
    let result = with_workspace(app, id, session, Access::ToolWrite, |files| {
        files.scan()?;
        let result = files.apply(request, Some(app), &mut undo);
        files.stale.store(true, Ordering::Release);
        result
    })?
    .ok_or("Reconnect your workspace folder.")?;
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
