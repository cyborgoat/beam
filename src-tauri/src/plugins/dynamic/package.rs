use super::*;
pub(super) fn extract_plugin_zip(bytes: &[u8], dest: &Path) -> Result<(), String> {
    if bytes.len() as u64 > MAX_PACKAGE_BYTES {
        return Err("Choose a plugin package smaller than 32 MiB.".into());
    }
    let reader = std::io::Cursor::new(bytes);
    let mut archive =
        zip::ZipArchive::new(reader).map_err(|_| "Invalid plugin archive. Download a fresh .beam-plugin file and retry.")?;
    fs::create_dir_all(dest).map_err(crate::error_message)?;

    let mut remaining = MAX_PACKAGE_BYTES;
    for index in 0..archive.len() {
        let mut file = archive
            .by_index(index)
            .map_err(|err| format!("Could not read plugin package: {err}"))?;
        let Some(enclosed) = file.enclosed_name().map(PathBuf::from) else {
            continue;
        };
        let out_path = dest.join(&enclosed);
        if file.is_dir() {
            fs::create_dir_all(&out_path).map_err(crate::error_message)?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(crate::error_message)?;
        }
        let mut output = fs::File::create(&out_path).map_err(crate::error_message)?;
        let mut limited = std::io::Read::take(&mut file, remaining + 1);
        let size = std::io::copy(&mut limited, &mut output).map_err(crate::error_message)?;
        remaining = remaining
            .checked_sub(size)
            .ok_or("Unpacked plugin exceeds 32 MB.")?;
    }

    // Support zips that wrap the plugin in a single top-level folder.
    if !dest.join("manifest.json").is_file() {
        let mut children = fs::read_dir(dest)
            .map_err(crate::error_message)?
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false))
            .collect::<Vec<_>>();
        if children.len() == 1 {
            let nested = children.remove(0).path();
            if nested.join("manifest.json").is_file() {
                for entry in fs::read_dir(&nested).map_err(crate::error_message)? {
                    let entry = entry.map_err(crate::error_message)?;
                    let target = dest.join(entry.file_name());
                    fs::rename(entry.path(), target).map_err(crate::error_message)?;
                }
                let _ = fs::remove_dir_all(nested);
            }
        }
    }
    Ok(())
}

pub(super) async fn prepare_package(
    app: &AppHandle,
    bytes: Vec<u8>,
) -> Result<(tempfile::TempDir, PluginManifest), String> {
    let root = app.state::<Registry>().paths().user_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let package = tempfile::Builder::new()
            .prefix(".extract-")
            .tempdir_in(root)
            .map_err(crate::error_message)?;
        extract_plugin_zip(&bytes, package.path())?;
        let plugin = load_plugin_dir(package.path(), PluginSource::User)?;
        Ok((package, plugin.manifest))
    })
    .await
    .map_err(crate::error_message)?
}
