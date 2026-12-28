//! Only Beam's editor calls these commands. No worker RPC can read an image,
//! supply a path to copy, or write a file with a chosen name.
use super::*;
use crate::image_decode::{still, INVALID, SLOT};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::ImageFormat;

const LARGE: &str = "Images must be 8 MiB or smaller.";
const LOCAL: &str = "Choose a local PNG, JPEG, WebP or GIF.";

#[derive(Serialize, Type)]
pub struct InsertedMarkdownImage {
    path: String,
    name: Option<String>,
}

// Resolve relative destinations against the document, including deliberate
// references outside the workspace. Never send a path to the WebView as a URL.
fn resolve(directory: &Path, source: &str) -> Result<PathBuf, String> {
    if source.len() > 8192 {
        return Err(LOCAL.into());
    }
    let raw = source.split(['?', '#']).next().unwrap_or("");
    let raw = if raw
        .get(..7)
        .is_some_and(|s| s.eq_ignore_ascii_case("file://"))
    {
        let local = &raw[7..];
        if !local.starts_with('/') {
            return Err(LOCAL.into());
        }
        local
    } else {
        raw
    };
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .map_err(|_| LOCAL)?;
    let path = decoded.replace('\\', "/");
    if path.is_empty() || path.starts_with("//") || path.chars().any(char::is_control) {
        return Err(LOCAL.into());
    }
    #[cfg(windows)]
    let path = if path.starts_with('/') && path.as_bytes().get(2) == Some(&b':') {
        &path[1..]
    } else {
        &path
    };
    #[cfg(windows)]
    let drive = path.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && path.get(1..3) == Some(":/");
    #[cfg(not(windows))]
    let drive = false;
    if path[if drive { 3 } else { 0 }..].contains(':') {
        return Err(LOCAL.into());
    }
    let path = Path::new(&path);
    if path.has_root() && !path.is_absolute() {
        return Err(LOCAL.into());
    }
    let mut result = if path.is_absolute() {
        PathBuf::new()
    } else {
        directory.to_owned()
    };
    for part in path.components() {
        match part {
            std::path::Component::ParentDir => {
                if !result.pop() {
                    return Err(LOCAL.into());
                }
            }
            std::path::Component::CurDir => {}
            _ => result.push(part),
        }
    }
    Ok(result)
}

fn is_image(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif"
    )
}

fn read_image(path: &Path) -> Result<(PathBuf, Vec<u8>), String> {
    if !is_image(path) {
        return Err(LOCAL.into());
    }
    #[cfg(windows)]
    {
        if !crate::core::local_path(path) {
            return Err(LOCAL.into());
        }
        let mut prefix = PathBuf::new();
        for part in path.components() {
            prefix.push(part);
            if let std::path::Component::Normal(name) = part {
                let name = name.to_str().ok_or(LOCAL)?;
                let stem = name.trim_start_matches('.');
                if valid_name(stem).is_err()
                    || matches!(
                        stem.split('.')
                            .next()
                            .unwrap_or_default()
                            .to_ascii_uppercase()
                            .as_str(),
                        "CONIN$" | "CONOUT$"
                    )
                    || fs::symlink_metadata(&prefix).is_ok_and(|meta| symlink(&meta))
                {
                    return Err(LOCAL.into());
                }
            }
        }
    }
    let missing = "Image unavailable. Check the file path.";
    let meta = fs::symlink_metadata(path).map_err(|_| missing)?;
    if symlink(&meta) || !meta.is_file() {
        return Err(LOCAL.into());
    }
    if meta.len() > MAX_BYTES {
        return Err(LARGE.into());
    }
    let path = path.canonicalize().map_err(|_| missing)?;
    let mut bytes = Vec::new();
    fs::File::open(&path)
        .map_err(|_| missing)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(LARGE.into());
    }
    Ok((path, bytes))
}

fn asset_directory(root: &Path, folder: &str) -> Result<PathBuf, String> {
    let parts: Vec<_> = folder.split('/').collect();
    if folder.len() > 512
        || parts.len() > 16
        || parts.iter().any(|part| valid_name(part) != Ok(*part))
    {
        return Err("Choose a relative image folder inside the workspace.".into());
    }
    let mut dir = root.to_owned();
    for part in parts {
        check(root, &dir)?;
        dir.push(part);
        if let Err(error) = fs::create_dir(&dir) {
            if error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(err(error));
            }
        }
    }
    check(root, &dir)?;
    if !dir.is_dir() {
        return Err("The image folder is a file.".into());
    }
    Ok(dir)
}

fn import(
    root: &Path,
    dir: &Path,
    folder: Option<&str>,
    selected: Option<PathBuf>,
    bytes: &[u8],
) -> Result<String, String> {
    let (format, _) = still(bytes, None)?;
    // A same-directory selection is already portable. A plugin with a
    // configured shared directory can still link other workspace files in place.
    let path = if let Some(path) =
        selected.filter(|p| p.parent() == Some(dir) || (folder.is_some() && p.starts_with(root)))
    {
        path
    } else {
        let shared = folder
            .map(|folder| asset_directory(root, folder))
            .transpose()?;
        let destination = shared.as_deref().unwrap_or(dir);
        let extension = match format {
            ImageFormat::Png => "png",
            ImageFormat::Jpeg => "jpg",
            ImageFormat::WebP => "webp",
            ImageFormat::Gif => "gif",
            _ => return Err(INVALID.into()),
        };
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
        let nonce = getrandom::u64().map_err(err)?;
        let path = destination.join(format!("image-{stamp}-{nonce:016x}.{extension}"));
        store(root, &path, bytes, None)?;
        path
    };
    let common = dir.ancestors().find(|p| path.starts_with(p)).ok_or(LOCAL)?;
    let up = dir.strip_prefix(common).map_err(err)?.components().count();
    let tail = path
        .strip_prefix(common)
        .map_err(err)?
        .to_str()
        .ok_or(LOCAL)?;
    Ok(format!(
        "{}{}",
        "../".repeat(up),
        tail.replace(std::path::MAIN_SEPARATOR, "/")
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn insert_markdown_image(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    asset_folder: Option<String>,
    data: Option<String>,
) -> Result<Option<InsertedMarkdownImage>, String> {
    directory(&window, &plugin_id, session, &location, Access::Write)?;
    let source = if let Some(data) = data {
        if data.len() > (MAX_BYTES as usize).div_ceil(3) * 4 {
            return Err(LARGE.into());
        }
        let bytes = STANDARD.decode(data).map_err(|_| INVALID)?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(LARGE.into());
        }
        (None, bytes)
    } else {
        let _guard =
            crate::acquire_dialog_guard(window.app_handle()).ok_or("Another dialog is open.")?;
        let picker = window.clone();
        let picked = tauri::async_runtime::spawn_blocking(move || {
            picker
                .dialog()
                .file()
                .set_parent(&picker)
                .set_title("Insert Image")
                .add_filter("Image", &["png", "jpg", "jpeg", "webp", "gif"])
                .blocking_pick_file()
        })
        .await
        .map_err(err)?;
        let Some(path) = picked else { return Ok(None) };
        let path = path.into_path().map_err(err)?;
        let (path, bytes) = tauri::async_runtime::spawn_blocking(move || read_image(&path))
            .await
            .map_err(err)??;
        (Some(path), bytes)
    };
    let permit = SLOT.acquire().await.map_err(|_| INVALID)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        // The workspace or plugin may have changed while the picker was open.
        let (root, dir) = directory(&window, &plugin_id, session, &location, Access::Write)?;
        let (path, bytes) = source;
        let name = path
            .as_ref()
            .and_then(|p| p.file_name()?.to_str())
            .map(str::to_owned);
        let path = import(&root, &dir, asset_folder.as_deref(), path, &bytes)?;
        // Also update the file tree when native filesystem watching is unavailable.
        attachments::file_changed(window.app_handle(), &plugin_id);
        Ok(Some(InsertedMarkdownImage { path, name }))
    })
    .await
    .map_err(err)?
}

fn preview(bytes: &[u8]) -> Result<String, String> {
    let (format, image) = still(bytes, None)?;
    // The webview handles orientation for originals. Animated formats get
    // only the decoded first frame, with a bounded transfer size.
    let mut frame;
    let (mime, bytes) = match format {
        ImageFormat::Jpeg => ("jpeg", bytes),
        ImageFormat::Png if !bytes.windows(4).any(|part| part == b"acTL") => ("png", bytes),
        ImageFormat::WebP if !bytes.windows(4).any(|part| part == b"ANIM") => ("webp", bytes),
        _ => {
            frame = vec![0; MAX_BYTES as usize];
            let mut out = std::io::Cursor::new(frame.as_mut_slice());
            image
                .write_to(&mut out, ImageFormat::Png)
                .map_err(|_| LARGE)?;
            let len = out.position() as usize;
            ("png", &frame[..len])
        }
    };
    Ok(format!(
        "data:image/{mime};base64,{}",
        STANDARD.encode(bytes)
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn preview_markdown_image(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    location: WorkspaceLocation,
    source: String,
) -> Result<String, String> {
    let permit = SLOT.acquire().await.map_err(|_| INVALID)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let (_, dir) = directory(&window, &plugin_id, session, &location, Access::Read)?;
        let (_, bytes) = read_image(&resolve(&dir, &source)?)?;
        preview(&bytes)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::DynamicImage;
    use std::io::Cursor;

    fn picture(format: ImageFormat) -> Vec<u8> {
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::new_rgba8(24, 18)
            .write_to(&mut bytes, format)
            .unwrap();
        bytes.into_inner()
    }

    #[test]
    fn pasted_and_external_images_are_immediate_unique_copies() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("workspace");
        let dir = root.join("A/B");
        fs::create_dir_all(&dir).unwrap();
        let bytes = picture(ImageFormat::Png);
        let external = root.parent().unwrap().join("outside.png");
        fs::write(&external, &bytes).unwrap();
        let first = import(&root, &dir, None, None, &bytes).unwrap();
        let second = import(&root, &dir, None, Some(external.clone()), &bytes).unwrap();
        assert_ne!(first, second);
        for path in [&first, &second] {
            assert!(path.starts_with("image-") && path.ends_with(".png") && !path.contains('/'));
            assert_eq!(read_image(&resolve(&dir, path).unwrap()).unwrap().1, bytes);
        }
        assert_eq!(fs::read(external).unwrap(), bytes);
        let at_root = import(&root, &root, None, None, &bytes).unwrap();
        assert!(at_root.starts_with("image-") && root.join(at_root).is_file());
        assert!(!root.join("assets").exists());
        let custom = import(&root, &root, Some("media/img"), None, &bytes).unwrap();
        assert!(custom.starts_with("media/img/"));
        let local = root.join("A/猫 1.png");
        fs::write(&local, &bytes).unwrap();
        let copied = import(&root, &dir, None, Some(local.clone()), &bytes).unwrap();
        assert_eq!(fs::read(dir.join(&copied)).unwrap(), bytes);
        assert_eq!(fs::read(&local).unwrap(), bytes);
        assert_eq!(
            import(&root, &dir, None, Some(dir.join(&copied)), &bytes).unwrap(),
            copied
        );
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 3);
        assert_eq!(
            import(&root, &dir, Some("unused"), Some(local.clone()), &bytes).unwrap(),
            "../猫 1.png"
        );
        assert_eq!(resolve(&dir, "../%E7%8C%AB%201.png").unwrap(), local);
        assert!(!root.join("unused").exists());
    }

    #[test]
    fn user_supplied_external_references_are_read_only_and_local() {
        let temp = tempfile::tempdir().unwrap();
        let parent = temp.path().canonicalize().unwrap();
        let dir = parent.join("workspace");
        fs::create_dir(&dir).unwrap();
        let path = parent.join("external #1.png");
        let bytes = picture(ImageFormat::Png);
        fs::write(&path, &bytes).unwrap();
        let relative = resolve(&dir, "../external%20%231.png").unwrap();
        assert_eq!(read_image(&relative).unwrap().1, bytes);
        let uri = tauri::Url::from_file_path(&path).unwrap();
        assert_eq!(
            read_image(&resolve(&dir, uri.as_str()).unwrap()).unwrap().1,
            bytes
        );
        #[cfg(unix)]
        assert_eq!(resolve(&dir, &uri.path()).unwrap(), path);
        #[cfg(windows)]
        assert_eq!(
            resolve(&dir, r"C:\Users\me\photo.jpg").unwrap(),
            Path::new(r"C:\Users\me\photo.jpg")
        );
        for invalid in [
            "data:image/png;base64,abc",
            "javascript:bad.png",
            "https://host/a.png",
            "//host/file.png",
            "file://host/secret.png",
            r"\\server\share\1.png",
            "%5c%5cserver%5c1.png",
            "%00.png",
            "C:photo.png",
        ] {
            assert!(resolve(&dir, invalid).is_err(), "{invalid}");
        }
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    }

    #[test]
    fn imports_validate_paths_contents_and_limits_before_writing() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for folder in [
            "",
            ".",
            "../elsewhere",
            "img/../foo",
            "/tmp",
            "C:/tmp",
            r"img\other",
            "a//b",
        ] {
            assert!(asset_directory(&root, folder).is_err());
        }
        assert!(import(&root, &root, Some("assets"), None, b"<svg/>").is_err());
        assert!(!root.join("assets").exists());
        let path = root.join("big.gif");
        fs::File::create(&path)
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        assert_eq!(read_image(&path).unwrap_err(), LARGE);
        for format in [ImageFormat::Png, ImageFormat::Gif, ImageFormat::WebP] {
            let url = preview(&picture(format)).unwrap();
            let mime = if format == ImageFormat::WebP {
                "webp"
            } else {
                "png"
            };
            assert!(url.starts_with(&format!("data:image/{mime};base64,")));
            let img =
                image::load_from_memory(&STANDARD.decode(url.split_once(',').unwrap().1).unwrap())
                    .unwrap();
            assert_eq!((img.width(), img.height()), (24, 18));
        }
        #[cfg(unix)]
        {
            let elsewhere = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(elsewhere.path(), root.join("redirect")).unwrap();
            assert!(asset_directory(&root, "redirect/subdir").is_err());
            assert!(!elsewhere.path().join("subdir").exists());
        }
    }
}
