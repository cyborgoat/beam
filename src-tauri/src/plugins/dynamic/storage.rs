use super::*;
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StoredFile {
    pub id: String,
    pub name: String,
    pub size_bytes: u32,
    pub created_at: f64,
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    if cleaned.is_empty() || cleaned.chars().all(|c| c == '.') {
        "attachment".into()
    } else {
        cleaned
    }
}

#[tauri::command]
#[specta::specta]
pub fn plugin_storage_get(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    key: String,
) -> Result<Option<String>, String> {
    if key.is_empty() || key.len() > 128 {
        return Err("Invalid storage key.".into());
    }
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::Storage,
    )?;
    db.plugin_kv_get(&plugin_id, &key)
        .map_err(crate::error_message)
}

#[tauri::command]
#[specta::specta]
pub fn plugin_storage_set(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    key: String,
    value: String,
) -> Result<(), String> {
    if key.is_empty() || key.len() > 128 {
        return Err("Invalid storage key.".into());
    }
    let limit = if plugin_id == AI_ID {
        history::value_limit(&key)
    } else {
        MAX_KV_VALUE_BYTES
    };
    if value.len() > limit {
        if limit > MAX_KV_VALUE_BYTES {
            return Err("Chat history exceeds the storage limit.".into());
        }
        return Err("Storage value exceeds the 2 MB limit.".into());
    }
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::Storage,
    )?;
    if plugin_id == AI_ID && key.starts_with("chats:") {
        return history::save(&app, &db, &key, &value);
    }
    reminders::save(
        &db,
        &app.state::<Registry>(),
        &plugin_id,
        session,
        &key,
        &value,
    )?;
    drop(db);
    widgets::changed(&app, &plugin_id, &key);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn plugin_storage_remove(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    key: String,
) -> Result<(), String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::Storage,
    )?;
    db.plugin_kv_remove(&plugin_id, &key)
        .map_err(crate::error_message)?;
    drop(db);
    widgets::changed(&app, &plugin_id, &key);
    drafts::forget(&plugin_id, &key);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn plugin_storage_list(
    app: AppHandle,
    plugin_id: String,
    session: u32,
) -> Result<Vec<String>, String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::Storage,
    )?;
    let mut keys = db
        .plugin_kv_list(&plugin_id)
        .map_err(crate::error_message)?;
    drafts::hide_open(&plugin_id, &mut keys);
    Ok(keys)
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_pick_files(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    multiple: bool,
) -> Result<Vec<StoredFile>, String> {
    let app = window.app_handle().clone();
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::FilesPick,
    )?;

    let Some(guard) = crate::acquire_dialog_guard(&app) else {
        return Ok(Vec::new());
    };

    let dialog_window = window.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<PathBuf>, String> {
        let builder = dialog_window
            .dialog()
            .file()
            .set_title("Select files to attach")
            .set_parent(&dialog_window);
        if multiple {
            let Some(paths) = builder.blocking_pick_files() else {
                return Ok(Vec::new());
            };
            paths
                .into_iter()
                .map(|p| p.into_path().map_err(crate::error_message))
                .collect()
        } else {
            let Some(path) = builder.blocking_pick_file() else {
                return Ok(Vec::new());
            };
            Ok(vec![path.into_path().map_err(crate::error_message)?])
        }
    })
    .await
    .map_err(crate::error_message)??;

    drop(guard);
    if window.label() == "main" {
        let _ = app.run_on_main_thread(move || {
            if window.is_visible().unwrap_or(false) {
                crate::focus_launcher(&window);
            }
        });
    }

    if picked.is_empty() {
        return Ok(Vec::new());
    }

    let files_dir = app.state::<Registry>().paths().plugin_files_dir(&plugin_id);
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<StoredFile>, String> {
        require_plugin_permission(
            &app.state::<Registry>(),
            &plugin_id,
            session,
            PluginPermission::FilesPick,
        )?;
        fs::create_dir_all(&files_dir).map_err(crate::error_message)?;
        let mut stored = Vec::with_capacity(picked.len());
        let index = app.state::<Index>();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;

        for source_path in picked {
            let meta = fs::metadata(&source_path).map_err(crate::error_message)?;
            if !meta.is_file() {
                continue;
            }
            if meta.len() > MAX_FILE_BYTES {
                return Err(format!(
                    "“{}” exceeds the 50 MB attachment limit.",
                    source_path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("file")
                ));
            }
            let original_name = source_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("attachment")
                .to_owned();
            let id = next_file_id();
            let rel_path = format!("{id}-{}", sanitize_filename(&original_name));
            let destination = files_dir.join(&rel_path);
            fs::copy(&source_path, &destination).map_err(crate::error_message)?;

            let record = PluginFileRecord {
                id: id.clone(),
                plugin_id: plugin_id.clone(),
                name: original_name.clone(),
                rel_path,
                size_bytes: meta.len() as i64,
                created_at: now,
            };
            {
                let db = index.db.lock().unwrap();
                if let Err(err) = require_plugin_permission(
                    &app.state::<Registry>(),
                    &plugin_id,
                    session,
                    PluginPermission::FilesPick,
                )
                .and_then(|_| db.plugin_file_insert(&record).map_err(crate::error_message))
                {
                    let _ = fs::remove_file(&destination);
                    return Err(crate::error_message(err));
                }
            }
            stored.push(StoredFile {
                id,
                name: original_name,
                size_bytes: meta.len().min(u64::from(u32::MAX)) as u32,
                created_at: now as f64,
            });
        }
        Ok(stored)
    })
    .await
    .map_err(crate::error_message)?
}

fn resolve_owned_file(app: &AppHandle, plugin_id: &str, file_id: &str) -> Result<PathBuf, String> {
    let record = {
        let index = app.state::<Index>();
        let db = index.db.lock().unwrap();
        db.plugin_file_get(plugin_id, file_id)
            .map_err(crate::error_message)?
            .ok_or("Attachment not found.")?
    };
    let files_dir = app.state::<Registry>().paths().plugin_files_dir(plugin_id);
    let path = files_dir.join(&record.rel_path);
    if !path.is_file() {
        return Err("Attachment file is missing from storage.".into());
    }
    Ok(path)
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_open_file(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    file_id: String,
) -> Result<(), String> {
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::FilesOpen,
    )?;
    let path = resolve_owned_file(&app, &plugin_id, &file_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_path(path.to_string_lossy().as_ref(), None::<&str>)
            .map_err(crate::error_message)
    })
    .await
    .map_err(crate::error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_reveal_file(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    file_id: String,
) -> Result<(), String> {
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::FilesOpen,
    )?;
    let path = resolve_owned_file(&app, &plugin_id, &file_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .reveal_item_in_dir(&path)
            .map_err(crate::error_message)
    })
    .await
    .map_err(crate::error_message)?
}

#[tauri::command]
#[specta::specta]
pub fn plugin_delete_file(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    file_id: String,
) -> Result<(), String> {
    let registry = app.state::<Registry>();
    let deleted = {
        let index = app.state::<Index>();
        let db = index.db.lock().unwrap();
        if require_plugin_permission(&registry, &plugin_id, session, PluginPermission::FilesPick)
            .is_err()
        {
            require_plugin_permission(&registry, &plugin_id, session, PluginPermission::Storage)?;
        }
        db.plugin_file_delete(&plugin_id, &file_id)
            .map_err(crate::error_message)?
    };
    if let Some(record) = deleted {
        let path = registry
            .paths()
            .plugin_files_dir(&plugin_id)
            .join(&record.rel_path);
        let _ = fs::remove_file(path);
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_open_url(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    url: String,
) -> Result<(), String> {
    require_plugin_permission(
        &app.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::OpenUrl,
    )?;
    let parsed = tauri::Url::parse(url.trim()).map_err(|_| "Enter a valid HTTP or HTTPS URL.")?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("Only HTTP and HTTPS URLs can be opened.".into());
    }
    let target = parsed.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(&target, None::<&str>)
            .map_err(crate::error_message)
    })
    .await
    .map_err(crate::error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_resource(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    file_id: String,
    kind: String,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::io::Read;
    tauri::async_runtime::spawn_blocking(move || {
        let permission = match kind.as_str() {
            "thumbnail" => PluginPermission::FilesOpen,
            "calendar" => PluginPermission::CalendarRead,
            _ => return Err("Unknown resource kind.".to_owned()),
        };
        require_plugin_permission(&app.state::<Registry>(), &plugin_id, session, permission)?;
        let path = resolve_owned_file(&app, &plugin_id, &file_id)?;
        let mut bytes = Vec::new();
        fs::File::open(&path)
            .map_err(crate::error_message)?
            .take(2 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(crate::error_message)?;
        if kind == "thumbnail" {
            let png = super::super::image_resource::normalize_icon(&bytes)?;
            return Ok(format!("data:image/png;base64,{}", STANDARD.encode(png)));
        }
        if bytes.len() > 2 * 1024 * 1024
            || !path
                .extension()
                .is_some_and(|s| s.eq_ignore_ascii_case("ics"))
            || !bytes.starts_with(b"BEGIN:VCALENDAR")
        {
            return Err("Choose an iCalendar file up to 2 MB.".into());
        }
        String::from_utf8(bytes).map_err(|_| "Expected UTF-8 iCalendar data.".into())
    })
    .await
    .map_err(crate::error_message)?
}
