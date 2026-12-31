//! Host-only file tree. User drops copy external files or move existing attachments.
//! Files outside the manifest stay out of search, tool calls and sidebar events.
use super::*;

#[derive(Deserialize, Type)]
pub struct WorkspaceLocation {
    workspace: String,
    folder: String,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct WorkspaceAttachment {
    pub(super) name: String,
    pub(super) revision: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) modified: Option<u32>,
}

pub(super) fn host_workspace<T>(
    window: &WebviewWindow,
    plugin_id: &str,
    session: u32,
    access: Access,
    operation: impl FnOnce(&mut Workspace) -> Result<T, String>,
) -> Result<T, String> {
    if window.label() != "main" && !window.label().starts_with(crate::editor_windows::PREFIX) {
        return Err("Open a workspace to use attachments.".into());
    }
    with_workspace(window.app_handle(), plugin_id, session, access, operation)?
        .ok_or_else(|| "Reconnect your workspace folder.".into())
}

pub(super) fn directory(
    window: &WebviewWindow,
    plugin_id: &str,
    session: u32,
    location: &WorkspaceLocation,
    access: Access,
) -> Result<(PathBuf, PathBuf), String> {
    host_workspace(window, plugin_id, session, access, |files| {
        files.validate_folder(&location.workspace, &location.folder)?;
        Ok((files.root.clone(), files.root.join(&location.folder)))
    })
}

impl Workspace {
    fn list_attachments(
        &mut self,
        workspace: &str,
    ) -> Result<HashMap<String, Vec<WorkspaceAttachment>>, String> {
        // Only opt-in file trees need names for out-of-scope files. Reuse the
        // same walk as documents and keep these names out of the plugin index.
        if self.attachments.is_none() || self.stale.load(Ordering::Acquire) {
            self.attachments.get_or_insert_with(HashMap::new);
            self.scan()?;
        }
        self.validate_folder(workspace, "")?;
        Ok(self.attachments.clone().unwrap_or_default())
    }

    fn attachment_path(
        &self,
        location: &WorkspaceLocation,
        file: &WorkspaceAttachment,
    ) -> Result<PathBuf, String> {
        self.validate_folder(&location.workspace, &location.folder)?;
        // Only a real row from the host index can be changed. The worker's
        // own files continue to go through its normal sidebar_drop handler.
        let listed = self
            .attachments
            .as_ref()
            .and_then(|entries| entries.get(&location.folder))
            .is_some_and(|entries| entries.contains(file));
        if !listed {
            return Err(CONFLICT.into());
        }
        Ok(self.root.join(&location.folder).join(&file.name))
    }

    // Only a user editing a filename in the host tree can change which
    // index owns a file. Worker-initiated renames still check both paths.
    fn rename_tree_file(
        &self,
        location: &WorkspaceLocation,
        file: &WorkspaceAttachment,
        document_id: Option<&str>,
        name: &str,
    ) -> Result<Value, String> {
        let from = if let Some(id) = document_id {
            self.validate_folder(&location.workspace, &location.folder)?;
            let entry = self.files.get(id).ok_or(CONFLICT)?;
            let path = self.root.join(&entry.relative);
            if entry.revision != file.revision
                || path.parent() != Some(self.root.join(&location.folder).as_path())
                || path.file_name() != Some(file.name.as_ref())
            {
                return Err(CONFLICT.into());
            }
            path
        } else {
            self.attachment_path(location, file)?
        };
        let to = from.with_file_name(valid_name(name)?);
        let visible = self.scope.allows(&to);
        let next = relocate(&self.root, &from, Some(to), &file.revision)?;
        Ok(if visible { next } else { Value::Null })
    }

    fn trash_attachment(
        &self,
        location: &WorkspaceLocation,
        file: &WorkspaceAttachment,
    ) -> Result<(), String> {
        let path = self.attachment_path(location, file)?;
        relocate(&self.root, &path, None, &file.revision)?;
        Ok(())
    }

    fn move_attachment(
        &self,
        location: &WorkspaceLocation,
        file: &WorkspaceAttachment,
        folder: &str,
    ) -> Result<(), String> {
        let from = self.attachment_path(location, file)?;
        self.move_file(&from, &file.revision, &location.workspace, folder)?;
        Ok(())
    }

    fn import_file(
        &self,
        location: &WorkspaceLocation,
        name: &str,
        bytes: &[u8],
    ) -> Result<(), String> {
        self.validate_folder(&location.workspace, &location.folder)?;
        if valid_name(name)? != name {
            return Err("A file name cannot start or end with spaces.".into());
        }
        let path = self.root.join(&location.folder).join(name);
        store(&self.root, &path, bytes, None)
    }
}

#[tauri::command]
#[specta::specta]
pub async fn list_workspace_attachments(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    workspace: String,
) -> Result<HashMap<String, Vec<WorkspaceAttachment>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        host_workspace(&window, &plugin_id, session, Access::Read, |files| {
            files.list_attachments(&workspace)
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
#[specta::specta]
pub async fn reveal_workspace_attachment(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    name: String,
    open: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (root, dir) = directory(&window, &plugin_id, session, &location, Access::Read)?;
        let path = dir.join(&name);
        if path.file_name() != Some(name.as_ref()) || path.parent() != Some(&dir) {
            return Err("Choose a file in this folder.".to_owned());
        }
        check(&root, &path)?;
        if !path.is_file() {
            return Err("Not a file.".to_owned());
        }
        if open
            && path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                matches!(
                    e.to_ascii_lowercase().as_str(),
                    "mp3"
                        | "wav"
                        | "m4a"
                        | "flac"
                        | "ogg"
                        | "aac"
                        | "opus"
                        | "mp4"
                        | "mov"
                        | "webm"
                        | "mkv"
                        | "avi"
                        | "m4v"
                        | "pdf"
                )
            })
        {
            return window
                .app_handle()
                .opener()
                .open_path(path.to_str().ok_or("Invalid path")?, None::<&str>)
                .map_err(err);
        }
        window
            .app_handle()
            .opener()
            .reveal_item_in_dir(path)
            .map_err(err)
    })
    .await
    .map_err(err)?
}

pub(super) fn file_changed(app: &AppHandle, plugin_id: &str) {
    if let Some(files) = app.state::<Workspaces>().0.lock().unwrap().get(plugin_id) {
        files.stale.store(true, Ordering::Release);
    }
    notify_views(app, plugin_id);
}

#[tauri::command]
#[specta::specta]
pub async fn move_workspace_folder(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    parent: String,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        directory(&window, &plugin_id, session, &location, Access::Write)?;
        let to = folders::move_target(&location.folder, &parent)?;
        let result = folders::change(
            &window,
            &plugin_id,
            session,
            &location.workspace,
            &location.folder,
            Some(to),
        )?;
        Ok(!result.is_null())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
#[specta::specta]
pub async fn rename_workspace_file(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    file: WorkspaceAttachment,
    document_id: Option<String>,
    name: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        let result = host_workspace(&window, &plugin_id, session, Access::Write, |files| {
            let next = files.rename_tree_file(&location, &file, document_id.as_deref(), &name)?;
            files.stale.store(true, Ordering::Release);
            Ok(next)
        });
        if result.as_ref().is_err_and(|error| error == CONFLICT) {
            file_changed(app, &plugin_id);
        }
        let next = result?;
        if document_id.is_some() || !next.is_null() {
            notify_write(app, &plugin_id, session, document_id, next);
        } else {
            notify_views(app, &plugin_id);
        }
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
#[specta::specta]
pub async fn move_workspace_attachment(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    file: WorkspaceAttachment,
    folder: String,
) -> Result<(), String> {
    change_attachment(window, plugin_id, session, location, file, Some(folder)).await
}

#[tauri::command]
#[specta::specta]
pub async fn trash_workspace_attachment(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    file: WorkspaceAttachment,
) -> Result<(), String> {
    change_attachment(window, plugin_id, session, location, file, None).await
}

async fn change_attachment(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    file: WorkspaceAttachment,
    destination: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result =
            host_workspace(
                &window,
                &plugin_id,
                session,
                Access::Write,
                |files| match destination {
                    Some(folder) => files.move_attachment(&location, &file, &folder),
                    None => files.trash_attachment(&location, &file),
                },
            );
        // Reconcile a stale selection even when filesystem watching is unavailable.
        if result.is_ok() || result.as_ref().is_err_and(|error| error == CONFLICT) {
            file_changed(window.app_handle(), &plugin_id);
        }
        result.map_err(|error| {
            if error == CONFLICT {
                "The attachment changed. Select it again.".into()
            } else {
                error
            }
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
#[specta::specta]
pub async fn import_workspace_file(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    name: String,
    data: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = decode(&data)?;
        host_workspace(&window, &plugin_id, session, Access::Write, |files| {
            files.import_file(&location, &name, &bytes)
        })?;
        file_changed(window.app_handle(), &plugin_id);
        Ok(())
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn move_attachments_between_nested_folders_and_root_without_editing_notes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir_all(root.join("Team/Art")).unwrap();
        let note = "![Screenshot](art.png)\n[Data](Team/Data.zip)";
        fs::write(root.join("Plan.md"), note).unwrap();
        fs::write(root.join("art.png"), [0, 255, 17]).unwrap();
        fs::write(root.join("Team/Data.zip"), b"archive").unwrap();
        let mut files = Workspace::new(
            root.clone(),
            WorkspaceSpec {
                multiple: false,
                location_label: None,
                extensions: vec!["md".into()],
            },
        );
        let workspace = digest(root.as_os_str().as_encoded_bytes());
        let location = |path: &str| WorkspaceLocation {
            workspace: workspace.clone(),
            folder: path.into(),
        };
        let listing = files.list_attachments(&workspace).unwrap();
        let image = &listing[""][0];
        let archive = &listing["Team"][0];
        files
            .move_attachment(&location(""), image, "Team/Art")
            .unwrap();
        assert!(!root.join("art.png").exists());
        assert_eq!(
            fs::read(root.join("Team/Art/art.png")).unwrap(),
            [0, 255, 17]
        );
        files
            .move_attachment(&location("Team"), archive, "")
            .unwrap();
        assert!(!root.join("Team/Data.zip").exists());
        assert_eq!(fs::read(root.join("Data.zip")).unwrap(), b"archive");
        assert_eq!(fs::read_to_string(root.join("Plan.md")).unwrap(), note);
        files.scan().unwrap();
        let listing = files.list_attachments(&workspace).unwrap();
        assert_eq!(listing["Team/Art"][0].name, "art.png");
        assert_eq!(listing[""][0].name, "Data.zip");
        assert_eq!(files.matches("").len(), 1);
    }

    #[test]
    fn rename_tree_files_across_extensions_preserves_contents_and_reindexes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir(root.join("Team")).unwrap();
        for name in ["art.v1.PNG", "used.PNG", "LICENSE"] {
            fs::write(root.join("Team").join(name), name).unwrap();
        }
        let mut files = Workspace::new(
            root.clone(),
            WorkspaceSpec {
                multiple: false,
                location_label: None,
                extensions: vec!["md".into()],
            },
        );
        let location = WorkspaceLocation {
            workspace: digest(root.as_os_str().as_encoded_bytes()),
            folder: "Team".into(),
        };
        let listing = files.list_attachments(&location.workspace).unwrap();
        let row = |name: &str| listing["Team"].iter().find(|f| f.name == name).unwrap();
        let image = row("art.v1.PNG");
        for bad in ["../escape.PNG", "used.PNG", ".PNG", ""] {
            assert!(files.rename_tree_file(&location, image, None, bad).is_err());
        }
        files
            .rename_tree_file(&location, image, None, "art.v2.jpg")
            .unwrap();
        files
            .rename_tree_file(&location, row("LICENSE"), None, "NOTICE.md")
            .unwrap();
        assert_eq!(
            fs::read(root.join("Team/art.v2.jpg")).unwrap(),
            b"art.v1.PNG"
        );
        assert_eq!(fs::read(root.join("Team/used.PNG")).unwrap(), b"used.PNG");
        files.scan().unwrap();
        let (id, entry) = files.files.iter().next().unwrap();
        let doc = WorkspaceAttachment {
            name: "NOTICE.md".into(),
            revision: entry.revision.clone(),
            modified: None,
        };
        assert!(files
            .rename_tree_file(&location, &doc, Some(id), "used.PNG")
            .is_err());
        assert!(files
            .rename_tree_file(&location, &doc, Some(id), "NOTICE")
            .unwrap()
            .is_null());
        files.scan().unwrap();
        assert!(files.files.is_empty());
        assert!(files.attachments.as_ref().unwrap()["Team"]
            .iter()
            .any(|f| f.name == "NOTICE"));
        assert_eq!(fs::read(root.join("Team/NOTICE")).unwrap(), b"LICENSE");
        assert!(!root.join("Team/art.v1.PNG").exists());
        assert!(files
            .rename_tree_file(&location, image, None, "stale.PNG")
            .is_err());
    }

    #[test]
    fn attachment_changes_refuse_collisions_and_stale_or_forged_sources() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir(root.join("Team")).unwrap();
        fs::write(root.join("data.pdf"), b"original").unwrap();
        fs::write(root.join("Team/data.pdf"), b"occupied").unwrap();
        fs::write(root.join("Note.md"), b"note").unwrap();
        let mut files = Workspace::new(
            root.clone(),
            WorkspaceSpec {
                multiple: false,
                location_label: None,
                extensions: vec!["md".into()],
            },
        );
        let location = WorkspaceLocation {
            workspace: digest(root.as_os_str().as_encoded_bytes()),
            folder: String::new(),
        };
        let listing = files.list_attachments(&location.workspace).unwrap();
        let file = &listing[""][0];
        files.move_attachment(&location, file, "").unwrap();
        assert_eq!(
            files.move_attachment(&location, file, "Team").unwrap_err(),
            TAKEN
        );
        assert_eq!(fs::read(root.join("data.pdf")).unwrap(), b"original");
        assert_eq!(fs::read(root.join("Team/data.pdf")).unwrap(), b"occupied");
        for folder in ["..", "missing", "/"] {
            assert!(files.move_attachment(&location, file, folder).is_err());
        }
        let invalid = WorkspaceLocation {
            workspace: "stale".into(),
            folder: String::new(),
        };
        assert!(files.move_attachment(&invalid, file, "Team").is_err());
        assert!(files.trash_attachment(&invalid, file).is_err());
        for name in ["Note.md", "../data.pdf", ".hidden"] {
            let forged = WorkspaceAttachment {
                name: name.into(),
                revision: file.revision.clone(),
                modified: file.modified,
            };
            assert!(files.move_attachment(&location, &forged, "Team").is_err());
            assert!(files.trash_attachment(&location, &forged).is_err());
        }
        fs::remove_file(root.join("Team/data.pdf")).unwrap();
        fs::write(root.join("data.pdf"), b"changed after drag").unwrap();
        assert_eq!(
            files.move_attachment(&location, file, "Team").unwrap_err(),
            CONFLICT
        );
        assert_eq!(
            files.trash_attachment(&location, file).unwrap_err(),
            CONFLICT
        );
        assert_eq!(
            fs::read(root.join("data.pdf")).unwrap(),
            b"changed after drag"
        );
        #[cfg(unix)]
        {
            fs::remove_file(root.join("data.pdf")).unwrap();
            std::os::unix::fs::symlink(root.join("Note.md"), root.join("data.pdf")).unwrap();
            assert!(files.move_attachment(&location, file, "Team").is_err());
            assert!(files.trash_attachment(&location, file).is_err());
        }
        assert!(!root.join("Team/data.pdf").exists());
        assert_eq!(fs::read(root.join("Note.md")).unwrap(), b"note");
    }

    #[test]
    fn drops_never_overwrite_or_extend_the_worker_grant() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir(root.join("Team")).unwrap();
        fs::write(root.join(".DS_Store"), "").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("root.PNG"), root.join("link.png")).unwrap();
        let mut files = Workspace::new(
            root.clone(),
            WorkspaceSpec {
                multiple: false,
                location_label: None,
                extensions: vec!["md".into()],
            },
        );
        files.scan().unwrap();
        let mut location = WorkspaceLocation {
            workspace: digest(root.as_os_str().as_encoded_bytes()),
            folder: "".into(),
        };
        files.import_file(&location, "root.PNG", b"png").unwrap();
        location.folder = "Team".into();
        files
            .import_file(&location, "story.md", b"# Story")
            .unwrap();
        files
            .import_file(&location, "archive.zip", &[0, 255])
            .unwrap();
        assert_eq!(
            files
                .import_file(&location, "archive.zip", b"replace")
                .unwrap_err(),
            TAKEN
        );
        assert_eq!(fs::read(root.join("Team/archive.zip")).unwrap(), [0, 255]);
        for name in [
            "../file.bin",
            "nested/file.txt",
            "NUL.txt",
            ".hidden",
            "bad:1.jpg",
        ] {
            assert!(files.import_file(&location, name, b"").is_err());
        }
        assert!(files
            .import_file(&location, "large.bin", &vec![0; MAX_BYTES as usize + 1])
            .is_err());
        location.folder = "..".into();
        assert!(files.import_file(&location, "wrong.txt", b"").is_err());
        let listing = files
            .handle(
                WorkspaceRequest::Search {
                    query: "".into(),
                    refresh: true,
                },
                None,
            )
            .unwrap();
        assert!(files.attachments.is_none());
        let entries = files.list_attachments(&location.workspace).unwrap();
        assert_eq!(entries[""].len(), 1);
        assert_eq!(entries[""][0].name, "root.PNG");
        assert_eq!(entries["Team"][0].name, "archive.zip");
        assert_eq!(listing["items"].as_array().unwrap().len(), 1);
        assert!(listing.get("attachments").is_none());
        assert!(!listing.to_string().contains("archive.zip"));
        assert!(files.matches("zip").is_empty());
        fs::rename(root.join("Team"), root.join("Design")).unwrap();
        fs::remove_file(root.join("root.PNG")).unwrap();
        files.scan().unwrap();
        let entries = files.list_attachments(&location.workspace).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries["Design"][0].name, "archive.zip");
        location.folder = "Design".into();
        location.workspace = "old".into();
        assert!(files.list_attachments(&location.workspace).is_err());
        assert!(files.import_file(&location, "wrong.txt", b"").is_err());
    }
}
