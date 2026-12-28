use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
pub(super) const MAX_BYTES: u64 = 8 * 1024 * 1024;
const LARGE: &str = "Workspace content exceeds 8 MiB.";
pub(super) const TAKEN: &str = "This name is already in use in this folder.";
pub(super) fn write_error(error: std::io::Error) -> String {
    use std::io::ErrorKind;
    match error.kind() {
        ErrorKind::AlreadyExists => TAKEN.into(),
        ErrorKind::PermissionDenied => {
            "Permission denied. Check write access to this folder.".into()
        }
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        _ if error.raw_os_error() == Some(rustix::io::Errno::NAMETOOLONG.raw_os_error()) => {
            "The name or path is too long. Choose a shorter name.".into()
        }
        #[cfg(windows)]
        _ if error.raw_os_error() == Some(206) => {
            "The name or path is too long. Choose a shorter name.".into()
        }
        _ => err(error),
    }
}

impl Workspace {
    // Callers select the source from their own index. Moving a listed file
    // needs its revision and destination only, regardless of format.
    pub(super) fn move_file(
        &self,
        path: &Path,
        revision: &str,
        workspace: &str,
        folder: &str,
    ) -> Result<Value, String> {
        self.validate_folder(workspace, folder)?;
        let to = self
            .root
            .join(folder)
            .join(path.file_name().ok_or(CONFLICT)?);
        relocate(&self.root, path, Some(to), revision)
    }

    pub(super) fn authorize(&self, path: &Path) -> Result<(), String> {
        if !self.scope.allows(path) {
            return Err("File type outside workspace grant.".into());
        }
        check(&self.root, path.parent().ok_or(CONFLICT)?)
    }
}
pub(super) fn metadata_revision(meta: &fs::Metadata) -> String {
    format!(
        "stat:{}:{:?}",
        meta.len(),
        meta.modified().unwrap_or(UNIX_EPOCH)
    )
}
pub(super) fn decode(s: &str) -> Result<Vec<u8>, String> {
    if s.len() > (MAX_BYTES as usize).div_ceil(3) * 4 {
        return Err(LARGE.into());
    }
    let bytes = STANDARD.decode(s).map_err(err)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(LARGE.into());
    }
    Ok(bytes)
}
fn bytes(root: &Path, path: &Path) -> Result<Vec<u8>, String> {
    check(root, path)?;
    let mut data = Vec::new();
    if !fs::metadata(path).map_err(err)?.is_file() {
        return Err(CONFLICT.into());
    }
    fs::File::open(path)
        .map_err(err)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(err)?;
    if data.len() as u64 > MAX_BYTES {
        return Err(LARGE.into());
    }
    Ok(data)
}
pub(super) fn read_bytes(root: &Path, path: &Path) -> Result<Value, String> {
    let data = bytes(root, path)?;
    Ok(json!({"content":STANDARD.encode(&data),"revision":digest(&data)}))
}
pub(super) fn store(
    root: &Path,
    path: &Path,
    data: &[u8],
    expected: Option<&str>,
) -> Result<(), String> {
    let parent = path.parent().ok_or(CONFLICT)?;
    check(root, parent)?;
    if data.len() as u64 > MAX_BYTES {
        return Err(LARGE.into());
    }
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(write_error)?;
    temp.write_all(data).map_err(err)?;
    temp.as_file().sync_all().map_err(err)?;
    if let Some(revision) = expected {
        if digest(&bytes(root, path)?) != revision {
            return Err(CONFLICT.into());
        }
        temp.as_file()
            .set_permissions(fs::metadata(path).map_err(err)?.permissions())
            .map_err(err)?;
        temp.persist(path).map_err(|e| write_error(e.error))?;
    } else {
        temp.persist_noclobber(path)
            .map_err(|e| write_error(e.error))?;
    }
    Ok(())
}
// A preflight check alone cannot protect a destination created concurrently.
#[cfg(any(target_os = "macos", target_os = "linux"))]
pub(super) fn rename_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    use rustix::fs::{renameat_with, RenameFlags, CWD};
    renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE).map_err(Into::into)
}

#[cfg(windows)]
pub(super) fn rename_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    use windows::{core::HSTRING, Win32::Storage::FileSystem::MoveFileW};
    // Both UTF-16 strings are owned for the duration of the synchronous call.
    unsafe {
        MoveFileW(
            &HSTRING::from(from.as_os_str()),
            &HSTRING::from(to.as_os_str()),
        )
    }
    .map_err(|_| std::io::Error::last_os_error())
}

pub(super) fn relocate(
    root: &Path,
    path: &Path,
    to: Option<PathBuf>,
    revision: &str,
) -> Result<Value, String> {
    check(root, path)?;
    let meta = fs::metadata(path).map_err(err)?;
    if !meta.is_file()
        || (if revision.starts_with("stat:") {
            metadata_revision(&meta)
        } else {
            digest(&bytes(root, path)?)
        }) != revision
    {
        return Err(CONFLICT.into());
    }
    let Some(to) = to else {
        trash::delete(path).map_err(err)?;
        return Ok(Value::Null);
    };
    if to != path {
        rename_without_replacing(path, &to).map_err(write_error)?;
    }
    Ok(json!(digest(to.as_os_str().as_encoded_bytes())))
}
