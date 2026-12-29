//! Local Beam AI history. The database lock serializes sweeps, deletes and worker saves.
use super::*;
use crate::{db::Database, error_message};
use serde_json::{json, Value};
use std::sync::LazyLock;

const POLICY: &str = "chat.archiveDays";
const DAY: i64 = 86_400_000;
const EVENT: &str = "beam://chat-history";

#[derive(Default)]
struct Live {
    // Multiple side panels can be mounted in the same webview.
    views: HashMap<(String, String), Protection>,
    // Only workers in this process can have stale writes in flight.
    deleted: HashSet<(String, String)>,
}

#[derive(Deserialize)]
struct Protection {
    scope: String,
    active: String,
    protected: HashSet<String>,
}

static LIVE: LazyLock<Mutex<Live>> = LazyLock::new(Default::default);

pub(crate) fn forget_window(label: &str) {
    LIVE.lock()
        .unwrap()
        .views
        .retain(|(owner, _), _| owner != label);
}

fn valid_scope(key: &str) -> bool {
    key.strip_prefix("chats:")
        .is_some_and(|hash| hash.len() == 64 && hash.bytes().all(|c| c.is_ascii_hexdigit()))
}

pub(super) fn value_limit(key: &str) -> usize {
    if key.get(..70).is_some_and(valid_scope)
        && key
            .get(70..)
            .is_some_and(|suffix| suffix.starts_with(':') && suffix.len() > 1)
    {
        MAX_KV_VALUE_BYTES + CHAT_IMAGE_BYTES
    } else {
        MAX_KV_VALUE_BYTES
    }
}

fn days(db: &Database) -> Result<i64, String> {
    Ok(db
        .plugin_kv_get("core", POLICY)
        .map_err(error_message)?
        .and_then(|s| s.parse().ok())
        .filter(|days| matches!(days, 0 | 3 | 7 | 14 | 30))
        .unwrap_or(3))
}

fn stamp(row: &Value, field: &str) -> i64 {
    row[field].as_i64().unwrap_or_default()
}

fn activity(row: &Value) -> i64 {
    stamp(row, "lastActiveAt").max(stamp(row, "updatedAt"))
}

// Preserve newer metadata when a different window saves a stale tab snapshot.
fn merge(row: &mut Value, saved: &Value) {
    if stamp(saved, "lastActiveAt") > stamp(row, "lastActiveAt") {
        row["lastActiveAt"] = saved["lastActiveAt"].clone();
    }
    if stamp(saved, "searchChangedAt") > stamp(row, "searchChangedAt") {
        row["webSearch"] = saved["webSearch"].clone();
        row["searchChangedAt"] = saved["searchChangedAt"].clone();
    }
    if stamp(saved, "pinChangedAt") > stamp(row, "pinChangedAt") {
        row["pinned"] = saved["pinned"].clone();
        row["pinChangedAt"] = saved["pinChangedAt"].clone();
    }
    if stamp(saved, "stateChangedAt") > stamp(row, "stateChangedAt") {
        row["stateChangedAt"] = saved["stateChangedAt"].clone();
        if saved["state"] == "archived" {
            row["state"] = json!("archived");
            row["archivedAt"] = saved["archivedAt"].clone();
            row["archiveOrigin"] = saved["archiveOrigin"].clone();
        } else {
            if row["state"] == "archived" {
                row["state"] = json!("closed");
            }
            if let Some(obj) = row.as_object_mut() {
                obj.remove("archiveOrigin");
                obj.remove("archivedAt");
            }
        }
    }
}

fn repair_active(index: &mut Value) {
    let Some(rows) = index["items"].as_array() else {
        return;
    };
    if !rows
        .iter()
        .any(|row| row["state"] == "open" && row["id"] == index["activeId"])
    {
        index["activeId"] = rows
            .iter()
            .rev()
            .find(|row| row["state"] == "open")
            .map(|row| row["id"].clone())
            .unwrap_or(json!(""));
    }
}

pub(super) fn save(app: &AppHandle, db: &Database, key: &str, value: &str) -> Result<(), String> {
    let ids = store(db, &LIVE.lock().unwrap(), key, value)?;
    if !ids.is_empty() {
        let _ = app.emit(EVENT, json!({"scope": &key[..70], "ids": ids}));
    }
    Ok(())
}

fn store(db: &Database, live: &Live, key: &str, value: &str) -> Result<Vec<String>, String> {
    let (scope, suffix) = key
        .get(..70)
        .zip(key.get(70..))
        .ok_or("Invalid chat key.")?;
    if !valid_scope(scope) {
        return Err("Invalid chat scope.".into());
    }
    if !suffix.is_empty() {
        let id = suffix
            .strip_prefix(":quick:")
            .or_else(|| suffix.strip_prefix(':'))
            .ok_or("Invalid chat ID.")?;
        if live.deleted.contains(&(scope.to_owned(), id.to_owned())) {
            return Err("This chat was deleted in another window.".into());
        }
        if !suffix.starts_with(":quick:") {
            db.plugin_kv_set(AI_ID, key, value).map_err(error_message)?;
            return Ok(vec![]);
        }
    }
    let mut next: Value = serde_json::from_str(value).map_err(error_message)?;
    let old: Value = db
        .plugin_kv_get(AI_ID, key)
        .map_err(error_message)?
        .map(|s| serde_json::from_str(&s))
        .transpose()
        .map_err(error_message)?
        .unwrap_or_default();
    let mut changed = Vec::new();
    if suffix.is_empty() {
        let saved: HashMap<_, _> = old["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| Some((item["id"].as_str()?, item)))
            .collect();
        let rows = next["items"].as_array_mut().ok_or("Invalid chat index.")?;
        rows.retain_mut(|row| {
            let Some(id) = row["id"].as_str() else {
                return false;
            };
            if live.deleted.contains(&(scope.to_owned(), id.to_owned())) {
                return false;
            }
            let previous = saved.get(id).copied();
            if let Some(previous) = previous {
                merge(row, previous);
            }
            if previous != Some(row) {
                changed.push(row["id"].as_str().unwrap().to_owned());
            }
            true
        });
        repair_active(&mut next);
    } else if let Some(id) = suffix.strip_prefix(":quick:") {
        if old["item"].is_object() {
            merge(&mut next["item"], &old["item"]);
        }
        changed.push(id.to_owned());
    }
    let value = next.to_string();
    if value.len() > value_limit(key) {
        return Err("Chat history exceeds the storage limit.".into());
    }
    db.plugin_kv_set(AI_ID, key, &value)
        .map_err(error_message)?;
    Ok(changed)
}

#[derive(Default)]
struct Profile {
    index: Option<Value>,
    quick: HashMap<String, Value>,
}

fn load(db: &Database, only: Option<&str>) -> Result<HashMap<String, Profile>, String> {
    // Extract just the quick chat metadata. Message bodies and file snapshots stay in SQLite.
    let mut stmt =
        db.0.prepare(
            "SELECT key, CASE WHEN length(key)=70 THEN value ELSE json_extract(value,'$.item') END
        FROM plugin_kv WHERE plugin_id=?1 AND key LIKE 'chats:%'
        AND (length(key)=70 OR substr(key,71,7)=':quick:') AND (?2 IS NULL OR substr(key,1,70)=?2)
        AND json_valid(value)",
        )
        .map_err(error_message)?;
    let mut rows = stmt
        .query(rusqlite::params![AI_ID, only])
        .map_err(error_message)?;
    let mut profiles: HashMap<String, Profile> = HashMap::new();
    while let Some(row) = rows.next().map_err(error_message)? {
        let key: String = row.get(0).map_err(error_message)?;
        let Some(scope) = key.get(..70).filter(|s| valid_scope(s)) else {
            continue;
        };
        let Ok(raw) = row.get::<_, String>(1) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let profile = profiles.entry(scope.to_owned()).or_default();
        if key == scope && value["items"].is_array() {
            profile.index = Some(value);
        } else if let Some(id) = key.get(77..).filter(|id| value["id"] == *id) {
            profile.quick.insert(id.to_owned(), value);
        }
    }
    Ok(profiles)
}

#[derive(Deserialize)]
struct Batch {
    scope: String,
    ids: HashSet<String>,
    archived: bool,
    #[serde(default)]
    pinned: HashSet<String>,
}

fn apply(
    db: &Database,
    live: &mut Live,
    now: i64,
    batch: Option<&Batch>,
) -> Result<HashMap<String, HashSet<String>>, String> {
    let interval = days(db)? * DAY;
    let mut changes = HashMap::new();
    if batch.is_none() && interval == 0 {
        return Ok(changes);
    }
    let tx = db.0.unchecked_transaction().map_err(error_message)?;
    let profiles = load(db, batch.map(|b| b.scope.as_str()))?;
    for (scope, mut profile) in profiles {
        let mut ids = HashSet::new();
        let mut excluded = HashSet::new();
        for view in live.views.values().filter(|p| p.scope == scope) {
            if batch.is_none() {
                excluded.insert(view.active.clone());
            }
            excluded.extend(view.protected.iter().cloned());
        }
        let rows = profile
            .index
            .iter()
            .filter_map(|v| v["items"].as_array())
            .flatten()
            .chain(profile.quick.values());
        for row in rows {
            let Some(id) = row["id"].as_str() else {
                continue;
            };
            let pinned = row["pinned"] == true;
            let archived = row["state"] == "archived";
            let eligible = if let Some(b) = batch {
                b.ids.contains(id) && archived == b.archived && (!pinned || b.pinned.contains(id))
            } else {
                !pinned && !archived && activity(row) <= now - interval
            };
            if eligible && stamp(row, "updatedAt") > 0 {
                ids.insert(id.to_owned());
            } else {
                excluded.insert(id.to_owned());
            }
        }
        ids.retain(|id| !excluded.contains(id));
        if ids.is_empty() {
            continue;
        }
        let archive = |row: &mut Value| {
            row["state"] = json!("archived");
            row["archivedAt"] = json!(now);
            row["stateChangedAt"] = json!(now);
            row["archiveOrigin"] = json!("auto");
        };
        if let Some(ref mut index) = profile.index {
            let rows = index["items"].as_array_mut().unwrap();
            rows.retain_mut(|row| {
                if !row["id"].as_str().is_some_and(|id| ids.contains(id)) {
                    return true;
                }
                if batch.is_some() {
                    return false;
                }
                archive(row);
                true
            });
            repair_active(index);
            db.plugin_kv_set(AI_ID, &scope, &index.to_string())
                .map_err(error_message)?;
        }
        for id in &ids {
            let key = format!("{scope}:quick:{id}");
            if batch.is_some() {
                db.plugin_kv_remove(AI_ID, &key).map_err(error_message)?;
                db.plugin_kv_remove(AI_ID, &format!("{scope}:{id}"))
                    .map_err(error_message)?;
            } else if let Some(row) = profile.quick.get_mut(id) {
                archive(row);
                db.0.execute("UPDATE plugin_kv SET value=json_set(value,'$.item',json(?1)) WHERE plugin_id=?2 AND key=?3",
                    rusqlite::params![row.to_string(),AI_ID,key]).map_err(error_message)?;
            }
        }
        changes.insert(scope, ids);
    }
    if let Some(batch) = batch {
        if changes.get(&batch.scope) != Some(&batch.ids) {
            return Err("Some chats changed or have unsent drafts or running replies. Refresh your selection.".into());
        }
    }
    tx.commit().map_err(error_message)?;
    if let Some(b) = batch {
        live.deleted
            .extend(b.ids.iter().map(|id| (b.scope.clone(), id.clone())));
    }
    Ok(changes)
}

fn cleanup(app: &AppHandle, batch: Option<&Batch>) -> Result<(), String> {
    let index = app.state::<Index>();
    let changes = {
        let db = index.db.lock().unwrap();
        let mut live = LIVE.lock().unwrap();
        apply(&db, &mut live, chrono::Utc::now().timestamp_millis(), batch)?
    };
    for (scope, ids) in changes {
        let _ = app.emit(EVENT, json!({"scope":scope,"ids":ids}));
    }
    Ok(())
}

pub(crate) fn start(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || loop {
        if let Err(e) = cleanup(&app, None) {
            eprintln!("Chat archive failed: {e}");
        }
        thread::sleep(Duration::from_secs(3600));
    });
}

pub(super) fn request(
    app: &AppHandle,
    label: &str,
    op: &str,
    value: &Value,
) -> Result<Value, String> {
    match op {
        "history.policy" | "history.setPolicy" if label == crate::preferences::WINDOW_LABEL => {
            let index = app.state::<Index>();
            let db = index.db.lock().unwrap();
            if op == "history.setPolicy" {
                let n = value
                    .as_i64()
                    .filter(|n| matches!(n, 0 | 3 | 7 | 14 | 30))
                    .ok_or("Invalid archive period.")?;
                db.plugin_kv_set("core", POLICY, &n.to_string())
                    .map_err(error_message)?;
            }
            return Ok(json!(days(&db)?));
        }
        "history.live" => {
            let token = value["token"].as_str().ok_or("Missing chat instance.")?;
            let key = (label.to_owned(), token.to_owned());
            let mut live = LIVE.lock().unwrap();
            if value["scope"].is_null() {
                live.views.remove(&key);
            } else {
                let p: Protection = serde_json::from_value(value.clone()).map_err(error_message)?;
                if !valid_scope(&p.scope) {
                    return Err("Invalid chat scope.".into());
                }
                live.views.insert(key, p);
            }
        }
        "history.sweep" => cleanup(app, None)?,
        "history.delete" => {
            let b: Batch = serde_json::from_value(value.clone()).map_err(error_message)?;
            let registry = app.state::<Registry>();
            let scope = format!("chats:{}", agent::context(&registry.config.read().unwrap()));
            if b.scope != scope
                || b.ids.is_empty()
                || value["confirmed"] != true
                || !b.ids.iter().all(|id| {
                    id.len() == 36 && id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
                })
            {
                return Err("Invalid chat selection or profile changed.".into());
            }
            cleanup(app, Some(&b))?;
        }
        _ => return Err("Unsupported history operation.".into()),
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (Database, String, Live) {
        let db = Database::open(Path::new(":memory:")).unwrap();
        let key = format!("chats:{}", "a".repeat(64));
        (db, key, Live::default())
    }
    #[test]
    fn image_allowance_is_scoped_to_chat_messages() {
        let (_, key, _) = fixture();
        assert_eq!(value_limit(&key), MAX_KV_VALUE_BYTES);
        assert_eq!(value_limit("chats:other:abc"), MAX_KV_VALUE_BYTES);
        assert_eq!(
            value_limit(&format!("{key}:abc")),
            MAX_KV_VALUE_BYTES + CHAT_IMAGE_BYTES
        );
        assert_eq!(
            value_limit(&format!("{key}:quick:abc")),
            MAX_KV_VALUE_BYTES + CHAT_IMAGE_BYTES
        );
    }

    #[test]
    fn archive_boundary_and_protections() {
        let (db, key, mut live) = fixture();
        let now = 10 * DAY;
        let old = now - 3 * DAY;
        let records = json!({"activeId":"active","items":[
            {"id":"active","updatedAt":old,"state":"open"},
            {"id":"draft","updatedAt":old,"state":"open"},
            {"id":"busy","updatedAt":old,"state":"open"},
            {"id":"pinned","pinned":true,"updatedAt":old,"state":"closed"},
            {"id":"read","updatedAt":old,"lastActiveAt":old+1,"state":"closed"},
            {"id":"manual","updatedAt":old,"state":"archived"},
            {"id":"idle","updatedAt":old,"state":"open"}
        ]});
        db.plugin_kv_set(AI_ID, &key, &records.to_string()).unwrap();
        live.views.insert(
            ("main".into(), "1".into()),
            Protection {
                scope: key.clone(),
                active: "active".into(),
                protected: HashSet::from(["draft".into(), "busy".into()]),
            },
        );
        let changes = apply(&db, &mut live, now, None).unwrap();
        assert_eq!(changes[&key], HashSet::from(["idle".to_owned()]));
        store(&db, &live, &key, &records.to_string()).unwrap();
        let saved = load(&db, None).unwrap()[&key].index.clone().unwrap();
        assert_eq!(saved["items"][6]["archiveOrigin"], "auto");
        assert_eq!(saved["items"][5], records["items"][5]);
        db.plugin_kv_set("core", POLICY, "0").unwrap();
        assert!(apply(&db, &mut live, now + DAY, None).unwrap().is_empty());
    }
    #[test]
    fn archive_preserves_inline_messages_and_checks_both_copies() {
        let (db, key, mut live) = fixture();
        let now = 10 * DAY;
        let index = json!({"items":[{"id":"a","updatedAt":1,"state":"closed"}]});
        db.plugin_kv_set(AI_ID, &key, &index.to_string()).unwrap();
        let messages = json!([{"role":"user","parts":[{"text":"Keep this"}]}]);
        for (id, updated) in [("a", now), ("b", 1)] {
            let quick =
                json!({"item":{"id":id,"updatedAt":updated,"state":"open"},"messages":messages});
            db.plugin_kv_set(AI_ID, &format!("{key}:quick:{id}"), &quick.to_string())
                .unwrap();
        }
        let changes = apply(&db, &mut live, now, None).unwrap();
        assert_eq!(changes[&key], HashSet::from(["b".to_owned()]));
        let raw = db
            .plugin_kv_get(AI_ID, &format!("{key}:quick:b"))
            .unwrap()
            .unwrap();
        let saved: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(saved["item"]["state"], "archived");
        assert_eq!(saved["messages"], messages);
    }

    #[test]
    fn delete_is_atomic_scoped_and_resists_late_saves() {
        let (db, key, mut live) = fixture();
        let other = format!("chats:{}", "b".repeat(64));
        let records = json!({"activeId":"a","items":[{"id":"a","updatedAt":1,"state":"open"}]});
        let quick =
            json!({"item":{"id":"b","pinned":true,"state":"open","updatedAt":1},"messages":[]});
        for scope in [&key, &other] {
            db.plugin_kv_set(AI_ID, scope, &records.to_string())
                .unwrap();
            db.plugin_kv_set(AI_ID, &format!("{scope}:a"), "[]")
                .unwrap();
            db.plugin_kv_set(AI_ID, &format!("{scope}:quick:b"), &quick.to_string())
                .unwrap();
        }
        let mut batch = Batch {
            scope: key.clone(),
            archived: false,
            ids: HashSet::from(["a".into(), "b".into()]),
            pinned: HashSet::new(),
        };
        assert!(apply(&db, &mut live, 10 * DAY, Some(&batch)).is_err());
        assert!(db
            .plugin_kv_get(AI_ID, &format!("{key}:a"))
            .unwrap()
            .is_some());
        batch.pinned.insert("b".into());
        apply(&db, &mut live, 10 * DAY, Some(&batch)).unwrap();
        assert!(store(&db, &live, &format!("{key}:a"), "[]").is_err());
        store(&db, &live, &key, &records.to_string()).unwrap();
        let saved = load(&db, None).unwrap();
        assert_eq!(saved[&key].index.as_ref().unwrap()["items"], json!([]));
        assert!(saved[&key].quick.is_empty());
        assert!(saved[&other].quick.contains_key("b"));
        assert_eq!(saved[&other].index.as_ref().unwrap(), &records);
    }
}
