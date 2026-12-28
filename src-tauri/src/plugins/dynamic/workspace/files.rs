use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
pub(super) const MAX_BYTES: u64 = 8 * 1024 * 1024;
const LARGE: &str = "Workspace content exceeds 8 MiB.";

impl Workspace {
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
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(err)?;
    temp.write_all(data).map_err(err)?;
    temp.as_file().sync_all().map_err(err)?;
    if let Some(revision) = expected {
        if digest(&bytes(root, path)?) != revision {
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
        // Link without replacing the destination. Never re-encode binary files.
        fs::hard_link(path, &to).map_err(err)?;
        if let Err(e) = fs::remove_file(path) {
            let _ = fs::remove_file(&to);
            return Err(err(e));
        }
    }
    Ok(json!(digest(to.as_os_str().as_encoded_bytes())))
}
