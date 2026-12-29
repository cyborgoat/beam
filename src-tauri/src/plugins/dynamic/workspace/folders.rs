//! Directory mutations operate on the entire subtree. A worker only learns
//! paths and document IDs already visible through its workspace grant.
use super::*;

pub(super) struct FolderSnapshot {
    pub(super) items: Vec<String>,
    pub(super) revision: String,
    subfolders: usize,
    markdown_only: bool,
    outside: usize,
}

impl FolderSnapshot {
    pub(super) fn inspect(
        files: &Workspace,
        folder: &str,
        reviewed_tool: bool,
    ) -> Result<Self, String> {
        let root = &files.root;
        let from = root.join(folder);
        if folder.is_empty() || from == *root || !from.is_dir() {
            return Err("Choose a workspace subfolder.".into());
        }
        check(root, &from)?;
        let mut items = vec![];
        let mut subfolders = 0;
        let mut outside = 0;
        let mut fingerprint = Sha256::new();
        for entry in walkdir::WalkDir::new(&from)
            .follow_links(false)
            .follow_root_links(false)
            .sort_by_file_name()
        {
            let entry =
                entry.map_err(|_| "Could not inspect the entire folder. Check its permissions.")?;
            let path = entry.path();
            let meta = fs::symlink_metadata(path).map_err(err)?;
            if symlink(&meta) || !(meta.is_dir() || meta.is_file()) {
                return Err("This folder contains a link or special file. Manage it in the system file manager.".into());
            }
            check(root, path)?;
            let relative = path
                .strip_prefix(root)
                .map_err(err)?
                .to_str()
                .ok_or(CONFLICT)?;
            fingerprint.update(relative.as_bytes());
            fingerprint.update([0, u8::from(meta.is_dir())]);
            if !reviewed_tool {
                // Include metadata for ungranted files, never their contents.
                fingerprint.update(metadata_revision(&meta).as_bytes());
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    fingerprint.update(meta.ino().to_le_bytes());
                }
            }
            if meta.is_dir() {
                subfolders += usize::from(entry.depth() != 0);
                continue;
            }
            if reviewed_tool && !markdown(path) {
                return Err("This folder contains files other than Markdown.".into());
            }
            if !files.scope.allows(path) {
                if reviewed_tool {
                    return Err("This folder contains files outside the workspace grant.".into());
                }
                outside += 1;
                continue;
            }
            if reviewed_tool {
                fingerprint.update(Sha256::digest(read(root, path)?.as_bytes()));
                if items.len() >= 1000 {
                    return Err("Choose a smaller folder to review.".into());
                }
            }
            items.push(relative.to_owned());
        }
        Ok(Self {
            items,
            subfolders,
            markdown_only: files.scope.markdown_only(),
            outside,
            revision: format!("{:x}", fingerprint.finalize()),
        })
    }

    pub(super) fn requires_confirmation(&self, trash: bool) -> bool {
        trash || self.outside != 0
    }

    fn confirm(
        &self,
        window: &WebviewWindow,
        plugin: &str,
        from: &Path,
        to: Option<&Path>,
    ) -> Result<bool, String> {
        let _guard =
            crate::acquire_dialog_guard(window.app_handle()).ok_or("Another dialog is open.")?;
        let count = self.items.len();
        let dirs = self.subfolders;
        let zh = crate::i18n::chinese();
        let (title, confirm, mut message) = match (zh, to) {
            (false, Some(to)) if from.parent() != to.parent() => (
                "Move folder?",
                "Move",
                format!(
                    "Move this folder and all its contents?\n\n{}\n→ {}",
                    from.display(), to.display()
                ),
            ),
            (true, Some(to)) if from.parent() != to.parent() => (
                "移动文件夹？",
                "移动",
                format!("移动此文件夹及其全部内容？\n\n{}\n→ {}", from.display(), to.display()),
            ),
            (false, Some(to)) => (
                "Rename folder?",
                "Rename",
                format!(
                    "{plugin} wants to rename this folder. Its contents will move with it.\n\n{}\n→ {}",
                    from.display(),
                    to.display()
                ),
            ),
            (false, None) => (
                "Move folder to Trash?",
                "Move to Trash",
                format!(
                    "{plugin} wants to move this folder and all its contents to Trash.\n\n{}",
                    from.display()
                ),
            ),
            (true, Some(to)) => (
                "重命名文件夹？",
                "重命名",
                format!(
                    "{plugin} 请求重命名此文件夹。文件夹的所有内容将一并移动。\n\n{}\n→ {}",
                    from.display(),
                    to.display()
                ),
            ),
            (true, None) => (
                "将文件夹移到废纸篓？",
                "移到废纸篓",
                format!(
                    "{plugin} 请求将此文件夹及其全部内容移到废纸篓。\n\n{}",
                    from.display()
                ),
            ),
        };
        message += &if zh {
            format!("\n\n授权文件 {count} 个，子文件夹 {dirs} 个。")
        } else {
            let kind = if self.markdown_only {
                "Markdown files"
            } else {
                "Files"
            };
            format!("\n\n{kind} · {count}    Subfolders · {dirs}")
        };
        if self.outside != 0 {
            let extra = self.outside;
            message += &if zh {
                format!("\n此操作还将影响 {extra} 个未授权文件。插件不会获得访问权限。")
            } else {
                let noun = if extra == 1 { "file" } else { "files" };
                format!("\nThis also affects {extra} other {noun} outside the plugin’s access. The plugin will not gain access to them.")
            };
        }
        Ok(window
            .dialog()
            .message(message)
            .title(title)
            .parent(window)
            .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancelCustom(
                confirm.into(),
                crate::i18n::tr("Cancel").into(),
            ))
            .blocking_show())
    }

    // Build the ID map before changing anything on disk. Do not report the
    // contents of mixed folders to the plugin, even after user approval.
    pub(super) fn apply(
        &self,
        files: &Workspace,
        folder: &str,
        destination: Option<&Path>,
    ) -> Result<Value, String> {
        let from = files.root.join(folder);
        let mut documents = json!({});
        for item in &self.items {
            let path = files.root.join(item);
            let rest = path.strip_prefix(&from).map_err(err)?;
            let id = digest(path.as_os_str().as_encoded_bytes());
            documents[id] =
                json!(destination.map(|to| digest(to.join(rest).as_os_str().as_encoded_bytes())));
        }
        if let Some(to) = destination {
            check(&files.root, to.parent().ok_or(CONFLICT)?)?;
            if to.starts_with(&from) {
                return Err("Choose a destination outside this folder.".into());
            }
            if fs::symlink_metadata(to).is_ok() {
                return Err(TAKEN.into());
            }
            rename_without_replacing(&from, to).map_err(write_error)?;
        } else {
            trash::delete(&from).map_err(err)?;
        }
        files.stale.store(true, Ordering::Release);
        Ok(documents)
    }
}

pub(super) fn notify(
    app: &AppHandle,
    id: &str,
    session: u32,
    workspace: &str,
    from: &str,
    to: Option<&Path>,
    documents: Value,
) -> Value {
    update_flags(app, id, &documents);
    let change = agent::publish_change(
        app,
        json!({
            "changeId": next_file_id(), "pluginId": id, "revision": session,
            "folder": { "workspace": workspace, "from": from, "to": to },
            "documents": documents,
        }),
    );
    notify_views(app, id);
    change
}

pub(super) fn move_target(folder: &str, parent: &str) -> Result<PathBuf, String> {
    let from = Path::new(folder);
    let parent = Path::new(parent);
    let name = from.file_name().ok_or("Choose a workspace subfolder.")?;
    if parent.starts_with(from) {
        return Err("Choose a destination outside this folder.".into());
    }
    Ok(parent.join(name))
}

pub(super) fn change(
    window: &WebviewWindow,
    id: &str,
    session: u32,
    workspace: &str,
    folder: &str,
    to: Option<PathBuf>,
) -> Result<Value, String> {
    let app = window.app_handle();
    let inspect = |files: &mut Workspace| {
        if files.stale.load(Ordering::Acquire) {
            files.scan()?;
        }
        files.validate_folder(workspace, folder)?;
        if let Some(to) = &to {
            let parent = to.parent().and_then(Path::to_str).ok_or(CONFLICT)?;
            files.validate_folder(workspace, parent)?;
            if to != Path::new(folder) && fs::symlink_metadata(files.root.join(to)).is_ok() {
                return Err(TAKEN.into());
            }
        }
        FolderSnapshot::inspect(files, folder, false)
    };
    let missing = "Reconnect your workspace folder.";
    let (root, snapshot) = with_workspace(app, id, session, Access::Write, |files| {
        inspect(files).map(|snapshot| (files.root.clone(), snapshot))
    })?
    .ok_or(missing)?;
    if to.as_deref() == Some(Path::new(folder)) {
        return Ok(json!(folder));
    }
    let destination = to.as_ref().map(|path| root.join(path));
    // Never hold the workspace registry lock across a native dialog. Recheck
    // the active grant, parent, and complete snapshot before committing.
    if snapshot.requires_confirmation(to.is_none())
        && !snapshot.confirm(window, id, &root.join(folder), destination.as_deref())?
    {
        return Ok(if to.is_some() {
            Value::Null
        } else {
            json!(false)
        });
    }
    with_workspace(app, id, session, Access::Write, |files| {
        if files.root != root || inspect(files)?.revision != snapshot.revision {
            return Err("This folder changed. Review its contents and try again.".into());
        }
        let documents = snapshot.apply(files, folder, destination.as_deref())?;
        notify(
            app,
            id,
            session,
            workspace,
            folder,
            to.as_deref(),
            documents,
        );
        Ok(to.as_ref().map_or_else(|| json!(true), |path| json!(path)))
    })?
    .ok_or(missing.into())
}
