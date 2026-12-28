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

// The reviewed tool path always requires a Markdown-only subtree, even
// when a command could ask the user to manage a mixed folder.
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
        let workspace = field("workspace")?;
        files.validate_folder(workspace, folder)?;
        let snapshot = FolderSnapshot::inspect(files, folder, true)?;
        if !commit {
            return Ok(json!({"items": snapshot.items, "revision": snapshot.revision}));
        }
        if op["revision"] != snapshot.revision {
            return Err(CONFLICT.into());
        }
        let to = match field("action")? {
            "trash" => None,
            "move" => {
                let parent = field("parent")?;
                files.validate_folder(workspace, parent)?;
                Some(Path::new(parent).join(valid_name(field("name")?)?))
            }
            _ => return Err(CONFLICT.into()),
        };
        let destination = to.as_ref().map(|p| files.root.join(p));
        let documents = snapshot.apply(files, folder, destination.as_deref())?;
        Ok(folders::notify(
            app,
            id,
            session,
            workspace,
            folder,
            to.as_deref(),
            documents,
        ))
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
