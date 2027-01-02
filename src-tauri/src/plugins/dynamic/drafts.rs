//! Recovery copies are separate from saved documents. Pending writes are drained
//! before transfer and quit. Only inactive copies appear in storage.list.
use super::*;
use crate::db::Database;
use std::sync::LazyLock;

#[derive(Default)]
struct Draft {
    owner: String,
    pending: Option<String>,
    generation: u64,
    revision: u32,
}
type Key = (String, String);
static DRAFTS: LazyLock<Mutex<HashMap<Key, Draft>>> = LazyLock::new(Default::default);
static NEXT: AtomicU64 = AtomicU64::new(1);

// Autosave takes the same database lock before checking the pending draft.
pub(super) fn remove_record(db: &Database, plugin: &str, key: &str) -> rusqlite::Result<()> {
    db.plugin_kv_remove(plugin, key)?;
    DRAFTS.lock().unwrap().remove(&(plugin.into(), key.into()));
    Ok(())
}

pub(super) fn hide_open(plugin: &str, keys: &mut Vec<String>) {
    let drafts = DRAFTS.lock().unwrap();
    keys.retain(|key| {
        !key.starts_with("draft:") || !drafts.contains_key(&(plugin.into(), key.clone()))
    });
}

fn persist(app: &AppHandle, db: &Database, key: &Key, draft: &mut Draft) -> Result<(), String> {
    if let Some(value) = &draft.pending {
        require_storage(app, &key.0, draft.revision)?;
        db.plugin_kv_set(&key.0, &key.1, value)
            .map_err(crate::error_message)?;
        draft.pending = None;
    }
    Ok(())
}

pub(crate) fn flush(app: &AppHandle, label: Option<&str>) {
    let Some(index) = app.try_state::<Index>() else {
        return;
    };
    let db = index.db.lock().unwrap();
    DRAFTS.lock().unwrap().retain(|key, draft| {
        if label.is_some_and(|l| l != draft.owner) {
            return true;
        }
        if let Err(e) = persist(app, &db, key, draft) {
            eprintln!("Could not save recovery copy: {e}");
        }
        // A quit can still be cancelled by the editor.
        label.is_none()
    });
}

#[tauri::command]
#[specta::specta]
pub fn plugin_draft(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    key: String,
    value: Option<String>,
    release: bool,
) -> Result<(), String> {
    if !key.starts_with("draft:")
        || key.len() > 128
        || value.as_ref().is_some_and(|s| s.len() > MAX_KV_VALUE_BYTES)
    {
        return Err("Invalid or oversized recovery copy.".into());
    }
    let app = window.app_handle().clone();
    let db = storage_db(&app, &plugin_id, session)?;
    let key = (plugin_id, key);
    let mut drafts = DRAFTS.lock().unwrap();
    if let Some(value) = value {
        let generation = NEXT.fetch_add(1, Ordering::Relaxed);
        drafts.insert(
            key.clone(),
            Draft {
                owner: window.label().into(),
                pending: Some(value),
                generation,
                revision: session,
            },
        );
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let handle = window.app_handle();
            let index = handle.state::<Index>();
            let db = index.db.lock().unwrap();
            let mut drafts = DRAFTS.lock().unwrap();
            if let Some(draft) = drafts.get_mut(&key).filter(|d| d.generation == generation) {
                if let Err(e) = persist(handle, &db, &key, draft) {
                    eprintln!("Could not autosave recovery copy: {e}");
                    let _ = window.emit_to(window.label(), "beam://draft-error", &key.0);
                }
            }
        });
    } else if let Some(draft) = drafts.get_mut(&key).filter(|d| d.owner == window.label()) {
        let result = persist(&app, &db, &key, draft);
        if release {
            drafts.remove(&key);
        }
        result?;
    }
    Ok(())
}

#[test]
fn removing_a_record_cancels_its_pending_autosave() {
    let db = Database::open(Path::new(":memory:")).unwrap();
    let key: Key = ("fixture".into(), "draft:pending".into());
    db.plugin_kv_set(&key.0, &key.1, "saved").unwrap();
    let draft = Draft {
        pending: Some("edited".into()),
        ..Draft::default()
    };
    DRAFTS.lock().unwrap().insert(key.clone(), draft);
    remove_record(&db, &key.0, &key.1).unwrap();
    assert!(!DRAFTS.lock().unwrap().contains_key(&key));
    assert_eq!(db.plugin_kv_get(&key.0, &key.1).unwrap(), None);
}
