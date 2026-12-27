use std::{fs::File, io::Read, path::Path};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, Manager};

use crate::{
    core::search::{
        in_scope, prepare, preview_kind, FileCategory, ItemKind, MatchTier, PreviewKind,
    },
    error_message,
    index::Index,
    plugins::{LauncherResponse, Registry, COMMAND_NAMESPACE},
};

#[derive(Serialize, Type)]
pub struct Favorites {
    ids: Vec<String>,
    results: LauncherResponse,
}

#[tauri::command]
#[specta::specta]
pub async fn favorites(app: AppHandle) -> Result<Favorites, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = app.state::<Index>();
        let (ids, records) = index
            .db
            .lock()
            .unwrap()
            .favorite_items()
            .map_err(error_message)?;
        let filters = index.filters.read().unwrap().clone();
        let roots = index.roots.read().unwrap().clone();
        let items = prepare(records)
            .iter()
            .filter(|item| filters.matches(item) && in_scope(&item.record, &roots))
            .map(|item| item.search_item(MatchTier::Path))
            .collect();
        let results = app
            .state::<Registry>()
            .favorites(&ids, items)
            .in_pin_order(&ids);
        Ok(Favorites { ids, results })
    })
    .await
    .map_err(error_message)?
}

#[tauri::command]
#[specta::specta]
pub fn set_favorite(app: AppHandle, id: String, pinned: bool) -> Result<(), String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    if !pinned {
        db.0.execute("DELETE FROM favorites WHERE id=?1", [id])
            .map_err(error_message)?;
        return Ok(());
    }
    if id.starts_with(COMMAND_NAMESPACE) {
        if !app.state::<Registry>().can_pin(&id) {
            return Err("This command cannot be pinned.".into());
        }
    } else if !db
        .item(&id)
        .map_err(error_message)?
        .is_some_and(|item| in_scope(&item, &index.roots.read().unwrap()))
    {
        return Err("This item is no longer indexed.".into());
    }
    db.0.execute("INSERT OR REPLACE INTO favorites (id) VALUES (?1)", [id])
        .map_err(error_message)?;
    Ok(())
}

#[derive(Serialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Preview {
    Text { text: String, truncated: bool },
    Image { url: String },
    Pdf { data: String },
}

#[tauri::command]
#[specta::specta]
pub async fn preview_file(app: AppHandle, path: String) -> Result<Preview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = app.state::<Index>();
        let record = index
            .db
            .lock()
            .unwrap()
            .item(&path)
            .map_err(error_message)?
            .filter(|record| record.kind == ItemKind::File)
            .ok_or("This file is no longer indexed.")?;
        let item = prepare(vec![record]).pop().unwrap();
        let roots = index.roots.read().unwrap().clone();
        let file = Path::new(&path);
        let resolved = file.canonicalize().map_err(error_message)?;
        if !index.filters.read().unwrap().matches(&item)
            || !in_scope(&item.record, &roots)
            || !roots.iter().any(|root| {
                Path::new(root)
                    .canonicalize()
                    .is_ok_and(|root| resolved.starts_with(root))
            })
            || !resolved.is_file()
            || file.is_symlink()
        {
            return Err("This file is outside your search scope.".into());
        }
        read_preview(
            &resolved,
            item.category,
            item.extension.as_deref().unwrap_or(""),
        )
    })
    .await
    .map_err(error_message)?
}

fn read_preview(path: &Path, category: FileCategory, ext: &str) -> Result<Preview, String> {
    let kind = preview_kind(category, ext).ok_or("Preview unavailable for this file type.")?;
    let binary = kind != PreviewKind::Text;
    let limit = if binary { 16 * 1024 * 1024 } else { 128 * 1024 };
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(error_message)?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(error_message)?;
    let truncated = bytes.len() > limit as usize;
    if binary {
        if truncated {
            return Err("Image and PDF previews are limited to 16 MB.".into());
        }
        let data = STANDARD.encode(bytes);
        if kind == PreviewKind::Pdf {
            return Ok(Preview::Pdf { data });
        }
        let mime = if ext == "jpg" { "jpeg" } else { ext };
        return Ok(Preview::Image {
            url: format!("data:image/{mime};base64,{data}"),
        });
    }
    if bytes.contains(&0) {
        return Err("Preview unavailable for this file type.".into());
    }
    bytes.truncate(limit as usize);
    let text = match std::str::from_utf8(&bytes) {
        Ok(text) => text.to_owned(),
        Err(e) if truncated && e.error_len().is_none() => {
            String::from_utf8_lossy(&bytes[..e.valid_up_to()]).into_owned()
        }
        _ => return Err("Preview requires UTF-8 text.".into()),
    };
    Ok(Preview::Text { text, truncated })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launcher_only_offers_previews_the_reader_can_attempt() {
        use crate::core::search::ItemRecord;
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), "sample").unwrap();
        for (name, supported) in [
            ("demo.GIF", true),
            ("demo.mp4", false),
            ("song.mp3", false),
            ("book.PDF", true),
            ("table.csv", true),
            ("table.xlsx", false),
            ("photo.heic", false),
            ("image.svg", false),
            ("notes.md", true),
            ("config.custom", true),
            ("archive.zip", false),
        ] {
            let item = prepare(vec![ItemRecord {
                name: name.into(),
                path: format!("/test/{name}"),
                kind: ItemKind::File,
            }])
            .pop()
            .unwrap();
            assert_eq!(
                item.search_item(MatchTier::Path).previewable,
                supported,
                "{name}"
            );
            assert_eq!(
                read_preview(
                    file.path(),
                    item.category,
                    item.extension.as_deref().unwrap()
                )
                .is_ok(),
                supported,
                "{name}"
            );
        }
    }

    #[test]
    fn previews_limit_text_and_reject_binary_data() {
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), "x".repeat(140000)).unwrap();
        assert!(matches!(
            read_preview(file.path(), FileCategory::Text, "rs"),
            Ok(Preview::Text {
                truncated: true,
                ..
            })
        ));
        std::fs::write(file.path(), [0, 1]).unwrap();
        assert!(read_preview(file.path(), FileCategory::Other, "bin").is_err());
    }
}
