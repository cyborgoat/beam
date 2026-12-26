use crate::{
    acquire_dialog_guard, error_message,
    index::{Index, IndexStatus},
};
use serde::Serialize;
use specta::Type;
use std::{
    fs,
    path::{Component, Path, PathBuf},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

fn unique_folders(paths: impl IntoIterator<Item = Option<PathBuf>>) -> Vec<String> {
    let mut roots = Vec::new();
    for path in paths.into_iter().flatten().filter(|path| path.is_dir()) {
        if let Ok(text) = path.into_os_string().into_string() {
            if !roots.contains(&text) {
                roots.push(text);
            }
        }
    }
    roots
}

pub fn defaults(app: &AppHandle) -> Vec<String> {
    let resolver = app.path();
    let media = media_folders(app.clone());
    unique_folders([
        resolver.desktop_dir().ok(),
        resolver.document_dir().ok(),
        resolver.download_dir().ok(),
        media.pictures,
        media.music,
        media.videos,
    ])
}

#[derive(Serialize, Type)]
pub struct MediaFolders {
    pictures: Option<PathBuf>,
    music: Option<PathBuf>,
    videos: Option<PathBuf>,
}

#[tauri::command]
#[specta::specta]
pub fn media_folders(app: AppHandle) -> MediaFolders {
    let resolver = app.path();
    MediaFolders {
        pictures: resolver.picture_dir().ok(),
        music: resolver.audio_dir().ok(),
        videos: resolver.video_dir().ok(),
    }
}

// Expand only a complete leading shortcut. Never interpret shell input.
fn expand(input: &str, home: Option<PathBuf>, roaming: Option<PathBuf>) -> PathBuf {
    let input = input.trim();
    let path = Path::new(input);
    let mut parts = path.components();
    let first = parts.next().and_then(|part| part.as_os_str().to_str());
    let base = match first {
        Some("~") => home,
        Some(token) if token.eq_ignore_ascii_case("%APPDATA%") => roaming,
        _ => None,
    };
    match base {
        Some(base) => base.join(parts.as_path()),
        None => path.to_owned(),
    }
}

fn resolve(app: &AppHandle, value: &str) -> PathBuf {
    let paths = app.path();
    let roaming = if cfg!(windows) {
        paths.data_dir().ok()
    } else {
        None
    };
    expand(value, paths.home_dir().ok(), roaming)
}

#[tauri::command]
#[specta::specta]
pub async fn choose_folder(
    window: WebviewWindow,
    initial_path: Option<String>,
) -> Result<Option<String>, String> {
    let app = window.app_handle().clone();
    let Some(_picker) = acquire_dialog_guard(&app) else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut picker = window
            .dialog()
            .file()
            .set_title("Choose a search folder")
            .set_parent(&window);
        if let Some(path) = initial_path {
            let path = resolve(&app, &path);
            if path.is_absolute() && path.is_dir() {
                picker = picker.set_directory(path);
            }
        }
        let Some(selected) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let path = selected.into_path().map_err(error_message)?;
        Ok(Some(
            path.into_os_string()
                .into_string()
                .map_err(|_| "Beam could not read this folder’s path.")?,
        ))
    })
    .await
    .map_err(error_message)?
}

fn same_folder(saved: &Path, canonical: &Path) -> bool {
    let Ok(other) = saved.canonicalize() else {
        return false;
    };
    if cfg!(windows) {
        other
            .to_string_lossy()
            .eq_ignore_ascii_case(&canonical.to_string_lossy())
    } else {
        other == canonical
    }
}

fn edited_roots(
    roots: &[String],
    previous: Option<&str>,
    path: &Path,
) -> Result<Vec<String>, String> {
    if path.as_os_str().is_empty() {
        return Err("Enter a folder path or choose Browse.".into());
    }
    if !path.is_absolute() {
        return Err("Enter a full folder path or choose Browse.".into());
    }
    let canonical = path
        .canonicalize()
        .map_err(|_| "Folder unavailable. Check the path and access permissions.")?;
    if !canonical.is_dir() {
        return Err("Choose a folder instead of a file.".into());
    }
    fs::read_dir(&canonical).map_err(|_| "Beam cannot read this folder. Check its permissions.")?;

    // Keep the user's spelling for display and watcher events, including mounted aliases.
    let normalized = if path.components().any(|c| c == Component::ParentDir) {
        canonical.clone()
    } else {
        path.components().collect::<PathBuf>()
    };
    let value = normalized
        .to_str()
        .ok_or("Beam could not read this folder’s path.")?;
    if roots.iter().any(|root| {
        Some(root.as_str()) != previous
            && (root == value || same_folder(Path::new(root), &canonical))
    }) {
        return Err("This folder is already in your search scope.".into());
    }
    let mut next = roots.to_vec();
    if let Some(previous) = previous {
        let current = next
            .iter_mut()
            .find(|root| root.as_str() == previous)
            .ok_or("The original folder is no longer in your search scope.")?;
        *current = value.to_owned();
    } else {
        next.push(value.to_owned());
    }
    Ok(next)
}

#[tauri::command]
#[specta::specta]
pub async fn save_search_folder(
    app: AppHandle,
    previous_path: Option<String>,
    path: String,
) -> Result<IndexStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = app.state::<Index>();
        let roots = index.roots.read().unwrap().clone();
        let next = edited_roots(&roots, previous_path.as_deref(), &resolve(&app, &path))?;
        index.replace_roots(&app, &roots, next, false)
    })
    .await
    .map_err(error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn remove_folder(app: AppHandle, path: String) -> Result<IndexStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = app.state::<Index>();
        let roots = index.roots.read().unwrap().clone();
        let mut next = roots.clone();
        next.retain(|root| root != &path);
        index.replace_roots(&app, &roots, next, false)
    })
    .await
    .map_err(error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn edit_application_folder(
    app: AppHandle,
    previous_path: Option<String>,
    path: Option<String>,
) -> Result<IndexStatus, String> {
    if !cfg!(windows) {
        return Err("Custom application folders are available on Windows.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let index = app.state::<Index>();
        let roots = index.custom_application_roots.read().unwrap().clone();
        let next = if let Some(path) = path {
            let path = resolve(&app, &path);
            let next = edited_roots(&roots, previous_path.as_deref(), &path)?;
            let canonical = path.canonicalize().map_err(error_message)?;
            if canonical.parent().is_none() {
                return Err("Choose an application folder inside the drive.".into());
            }
            if crate::core::indexer::application_roots()
                .iter()
                .any(|root| same_folder(root, &canonical))
            {
                return Err("Beam already searches this application folder automatically.".into());
            }
            next
        } else {
            let previous = previous_path.ok_or("Choose an application folder to remove.")?;
            roots
                .iter()
                .filter(|root| **root != previous)
                .cloned()
                .collect()
        };
        index.replace_application_folders(&app, &roots, next)
    })
    .await
    .map_err(error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn reset_search_scope(app: AppHandle) -> Result<IndexStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = app.state::<Index>();
        let roots = index.roots.read().unwrap().clone();
        index.replace_roots(&app, &roots, defaults(&app), true)
    })
    .await
    .map_err(error_message)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fresh_and_reset_defaults_include_available_media_folders_once() {
        let temp = tempfile::tempdir().unwrap();
        let mut paths = Vec::new();
        for name in [
            "Desktop",
            "Documents",
            "Downloads",
            "Pictures",
            "Music",
            "Videos",
        ] {
            let path = temp.path().join(name);
            fs::create_dir(&path).unwrap();
            paths.push(path);
        }
        let mut candidates = paths.clone();
        candidates.push(paths[1].clone());
        candidates.push(temp.path().join("missing"));
        let roots = unique_folders(candidates.into_iter().map(Some));
        assert_eq!(
            roots,
            paths
                .iter()
                .map(|path| path.to_str().unwrap())
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn expands_only_supported_leading_path_components() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().to_path_buf();
        let roaming = home.join("Roaming");
        let resolve = |text| expand(text, Some(home.clone()), Some(roaming.clone()));
        assert_eq!(resolve("~/Projects"), home.join("Projects"));
        assert_eq!(resolve("~"), home);
        assert_eq!(
            resolve("%appdata%/My App/Downloads"),
            roaming.join("My App/Downloads")
        );
        assert_eq!(resolve("%APPDATA%backup"), Path::new("%APPDATA%backup"));
        assert_eq!(resolve("~someone"), Path::new("~someone"));
        assert!(!expand("%APPDATA%/missing", None, None).is_absolute());
        #[cfg(windows)]
        assert_eq!(
            resolve(r"%APPDATA%\My App\Downloads"),
            roaming.join("My App/Downloads")
        );
    }

    #[test]
    fn folder_edits_validate_before_replacing_and_allow_nested_folders() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("Projects");
        let child = parent.join("Notes");
        let sibling = dir.path().join("Work");
        fs::create_dir_all(&child).unwrap();
        fs::create_dir(&sibling).unwrap();
        let file = parent.join("file.txt");
        fs::write(&file, "test").unwrap();

        let roots = edited_roots(&[], None, &parent).unwrap();
        let old = Some(roots[0].as_str());
        for bad in [
            Path::new(""),
            Path::new("relative"),
            &dir.path().join("missing"),
            &file,
        ] {
            assert!(edited_roots(&roots, old, bad).is_err());
        }
        assert!(edited_roots(&roots, None, &parent.join(".")).is_err());
        assert!(edited_roots(&roots, None, &child.join("..")).is_err());
        assert!(edited_roots(&roots, Some("stale"), &sibling).is_err());
        let nested = edited_roots(&roots, None, &child).unwrap();
        assert!(edited_roots(&nested, old, &child).is_err());
        assert_eq!(
            edited_roots(&nested, old, &sibling).unwrap(),
            [sibling.to_str().unwrap(), child.to_str().unwrap()]
        );
        assert_eq!(fs::read_to_string(file).unwrap(), "test");
    }
}
