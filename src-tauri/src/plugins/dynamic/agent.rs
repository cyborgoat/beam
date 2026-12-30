//! Trusted webview boundary. Neither the model nor tool workers receive an IPC
//! handle. Only the host review UI receives the single-use commit ticket.
use super::*;
use serde_json::{json, Value};
use std::sync::LazyLock;

const POLICY: &str = "agent.enabled";
const STALE: &str = "Tool access or data changed. Review the request again.";
#[derive(Deserialize)]
struct Request {
    op: String,
    #[serde(default)]
    id: String,
    #[serde(default)]
    revision: u32,
    #[serde(default)]
    profile: String,
    #[serde(default)]
    source: String,
    #[serde(default)]
    value: Value,
}

enum Change {
    Proposal(Value),
    StorageUndo(Value),
    LinkedUndo(Value, Box<Request>),
    WorkspaceUndo(workspace::WorkspaceUndo),
}
struct Ticket {
    created: Instant,
    window: String,
    change: Change,
    target: (String, u32, String, String),
}

static PENDING: LazyLock<Mutex<HashMap<String, Ticket>>> = LazyLock::new(Default::default);

// Only live undo capabilities travel with a successful launcher handoff.
// Pending proposals stay bound to the webview that presented their review.
pub(crate) fn transfer_chat_undo(tokens: &[String], destination: &str) {
    let mut pending = PENDING.lock().unwrap();
    for token in tokens {
        if let Some(ticket) = pending.get_mut(token) {
            if ticket.window == "main" && !matches!(ticket.change, Change::Proposal(_)) {
                ticket.window = destination.to_owned();
            }
        }
    }
}

pub(super) fn context(config: &Config) -> String {
    use sha2::{Digest, Sha256};
    let identity = (
        config.options.profile(AI_ID).map(|p| &p.id),
        config.options.get(AI_ID, "endpoint"),
        config.options.get(AI_ID, "model"),
    );
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&identity).unwrap())
    )
}

pub(crate) fn reader_model(app: &AppHandle, scope: &str) -> Result<String, String> {
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    if !config
        .enabled_plugin(AI_ID)
        .is_some_and(|p| p.source == PluginSource::Builtin)
        || scope
            .strip_prefix("chats:")
            .is_none_or(|key| key != context(&config))
    {
        return Err(STALE.into());
    }
    Ok(config.options.get(AI_ID, "model").to_owned())
}

// Bind each turn to the loaded worker and the actual data source. Never send
// local folder paths to the webview or the model as part of discovery.
fn source_id(db: &crate::db::Database, plugin: &DynamicPlugin) -> Result<String, String> {
    use rusqlite::OptionalExtension;
    use sha2::{Digest, Sha256};
    let Some(code) = plugin.tool_identity() else {
        return Ok(String::new());
    };
    let root: Option<String> =
        db.0.query_row(
            "SELECT root FROM workspace_grants WHERE plugin=?1 AND fingerprint=?2",
            rusqlite::params![plugin.id(), plugin.fingerprint],
            |r| r.get(0),
        )
        .optional()
        .map_err(crate::error_message)?;
    let source = (plugin.id(), plugin.fingerprint, code, root);
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&source).unwrap())
    ))
}

pub(super) fn integration_key(id: &str) -> String {
    format!("agent.integration.{id}")
}

// Newly discovered plugins start selected. The global switch gates all tool access.
fn selected(db: &crate::db::Database, id: &str) -> Result<bool, String> {
    Ok(db
        .plugin_kv_get("core", &integration_key(id))
        .map_err(crate::error_message)?
        .as_deref()
        != Some("false"))
}

pub(super) fn enable_tools_by_default(db: &crate::db::Database) -> rusqlite::Result<()> {
    if db.plugin_kv_get("core", POLICY)?.is_none() {
        db.plugin_kv_set("core", POLICY, "true")?;
    }
    Ok(())
}

pub(super) fn tools_enabled(db: &crate::db::Database) -> Result<bool, String> {
    Ok(db
        .plugin_kv_get("core", POLICY)
        .map_err(crate::error_message)?
        .as_deref()
        == Some("true"))
}

fn permitted(db: &crate::db::Database, id: &str) -> Result<bool, String> {
    Ok(tools_enabled(db)? && selected(db, id)?)
}

fn check_access(app: &AppHandle, req: &Request) -> Result<(), String> {
    let db = app.state::<Index>();
    let db = db.db.lock().unwrap();
    check_locked(app, &db, req)
}

fn check_locked(app: &AppHandle, db: &crate::db::Database, req: &Request) -> Result<(), String> {
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    if !config
        .enabled_plugin(AI_ID)
        .is_some_and(|p| p.source == PluginSource::Builtin)
        || context(&config) != req.profile
        || req.source.is_empty()
        || !config
            .session(&req.id, req.revision)
            .is_some_and(|p| p.manifest.tools && source_id(&db, p).as_ref() == Ok(&req.source))
        || !permitted(&db, &req.id)?
    {
        return Err(STALE.into());
    }
    Ok(())
}

fn available_commands(p: &DynamicPlugin, config: &Config) -> Vec<Value> {
    // Group members inherit enablement and have no individual settings row.
    p.manifest
        .commands
        .iter()
        .filter(|cmd| {
            config
                .options
                .commands
                .get(&cmd.full_id)
                .is_none_or(|c| c.enabled)
        })
        .map(|cmd| json!({"id":cmd.id,"title":cmd.name,"argument":cmd.accepts_argument}))
        .collect()
}

fn can_change_access(
    label: &str,
    req: &Request,
    config: &Config,
    db: &crate::db::Database,
) -> Result<bool, String> {
    if label == crate::preferences::WINDOW_LABEL {
        return Ok(true);
    }
    if config.enabled_plugin(AI_ID).is_none() {
        return Ok(false);
    }
    let editor = label.strip_prefix(crate::editor_windows::PREFIX);
    let chat = label == "main" || editor == Some(AI_ID);
    Ok(match req.op.as_str() {
        // A detached editor can also host Beam's side chat. Its individual
        // plugin switches are conversation filters and never write policy.
        "enable" => {
            chat || editor
                .and_then(|id| config.enabled_plugin(id))
                .is_some_and(|p| p.manifest.tools && p.manifest.presentation.is_some())
        }
        "integration" => {
            chat && tools_enabled(db)?
                && req.id != AI_ID
                && config
                    .enabled_plugin(&req.id)
                    .is_some_and(|p| p.manifest.tools)
        }
        _ => false,
    })
}

fn status(app: &AppHandle, req: &Request, label: &str) -> Result<Value, String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    let profile = context(&config);
    let ai = config
        .plugin(AI_ID)
        .filter(|p| p.source == PluginSource::Builtin)
        .ok_or(STALE)?;
    if req.op != "status" && !can_change_access(label, req, &config, &db)? {
        return Err("Open AI settings to change access.".into());
    }
    let mut providers = vec![];
    for p in config
        .plugins
        .iter()
        .filter(|p| p.id() != AI_ID && config.enabled(p))
    {
        let commands = available_commands(p, &config);
        if commands.is_empty() {
            continue;
        }
        let source = source_id(&db, p)?;
        if req.op == "integration" && req.id == p.id() {
            if req.revision != p.fingerprint || req.source != source {
                return Err(STALE.into());
            }
            let choice = req.value.as_bool().ok_or(STALE)?;
            db.plugin_kv_set(
                "core",
                &integration_key(p.id()),
                if choice { "true" } else { "false" },
            )
            .map_err(crate::error_message)?;
        }
        providers.push(json!({
            "id":p.id(), "name":p.name(), "icon":p.manifest.icon, "description":p.manifest.description,
            "tools":p.manifest.tools, "transfer":p.manifest.transfer, "primaryCommand":p.manifest.primary_command,
            "commands":commands, "selected":selected(&db,p.id())?,
            "revision":p.fingerprint, "source":source
        }));
    }
    if req.op == "enable" {
        let enabled = req.value.as_bool().ok_or(STALE)?;
        db.plugin_kv_set("core", POLICY, if enabled { "true" } else { "false" })
            .map_err(crate::error_message)?;
    }
    if req.op == "clear" {
        if config.enabled(ai) {
            return Err("Disable Beam AI before clearing its history.".into());
        }
        db.0.execute(
            "DELETE FROM plugin_kv WHERE plugin_id=?1 AND key LIKE 'chats:%'",
            [AI_ID],
        )
        .map_err(crate::error_message)?;
    }
    if req.op != "status" {
        if req.op == "integration" {
            if req.value != true {
                PENDING
                    .lock()
                    .unwrap()
                    .retain(|_, ticket| ticket.target.0 != req.id && !matches!(&ticket.change, Change::LinkedUndo(_, other) if other.id == req.id));
            }
        } else {
            PENDING.lock().unwrap().clear();
        }
        let _ = app.emit("beam://agent-settings", ());
    }
    let enabled = config.enabled(ai) && tools_enabled(&db)?;
    Ok(
        json!({"enabled":enabled,"profile":profile,"providers":providers,
        "search": web_search::status(&db)?}),
    )
}

fn storage_change(app: &AppHandle, req: &Request, effect: &Value) -> Result<Value, String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    store(app, &db, req, effect)?;
    drop(db);
    widgets::changed(app, &req.id, effect["key"].as_str().ok_or(STALE)?);
    Ok(Value::Null)
}

fn store(
    app: &AppHandle,
    db: &crate::db::Database,
    req: &Request,
    effect: &Value,
) -> Result<(), String> {
    let key = effect["key"]
        .as_str()
        .filter(|k| !k.is_empty() && k.len() <= 128)
        .ok_or(STALE)?;
    require_plugin_permission(
        &app.state::<Registry>(),
        &req.id,
        req.revision,
        PluginPermission::Storage,
    )?;
    let before = db
        .plugin_kv_get(&req.id, key)
        .map_err(crate::error_message)?;
    if json!(before) != effect["before"] {
        return Err(STALE.into());
    }
    match &effect["after"] {
        Value::String(v) if v.len() <= MAX_KV_VALUE_BYTES => {
            reminders::save(db, &app.state::<Registry>(), &req.id, req.revision, key, v)?;
        }
        Value::Null if effect.get("after").is_some() => db
            .plugin_kv_remove(&req.id, key)
            .map_err(crate::error_message)?,
        _ => return Err("Invalid data or storage limit exceeded.".into()),
    }
    Ok(())
}

fn reverse(effect: &mut Value) {
    let after = effect["after"].take();
    effect["after"] = effect["before"].take();
    effect["before"] = after;
    effect["changeType"] = match effect["changeType"].as_str() {
        Some("create") => json!("delete"),
        Some("delete") => json!("create"),
        _ => json!("update"),
    };
}

// Both snapshots (including a read-only source for copy) must still match.
// No notifications can escape if either write or reminder validation fails.
fn linked(
    app: &AppHandle,
    dest: &Request,
    effect: &Value,
    source: &Request,
) -> Result<Value, String> {
    if source.id == dest.id || source.profile != dest.profile {
        return Err(STALE.into());
    }
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let tx = db.0.unchecked_transaction().map_err(crate::error_message)?;
    let mut format = None;
    let pair = [
        (dest, effect, "destination"),
        (source, &source.value, "source"),
    ];
    for (req, value, direction) in pair {
        check_locked(app, &db, req)?;
        {
            let registry = app.state::<Registry>();
            let config = registry.config.read().unwrap();
            let capability = config
                .session(&req.id, req.revision)
                .and_then(|p| p.manifest.transfer.as_ref())
                .ok_or(STALE)?;
            if capability.direction != direction
                || value["key"] != capability.key
                || format
                    .replace(capability.format.clone())
                    .is_some_and(|f| f != capability.format)
            {
                return Err(STALE.into());
            }
        }
        if direction == "source" && value["kind"] == "guard" {
            if json!(db
                .plugin_kv_get(&req.id, value["key"].as_str().ok_or(STALE)?)
                .map_err(crate::error_message)?)
                != value["before"]
            {
                return Err(STALE.into());
            }
        } else if value["kind"] == "storage" {
            store(app, &db, req, value)?;
        } else {
            return Err(STALE.into());
        }
    }
    tx.commit().map_err(crate::error_message)?;
    drop(db);
    let mut changes = Vec::new();
    for (req, value, _) in pair {
        if value["kind"] == "guard" {
            continue;
        }
        widgets::changed(app, &req.id, value["key"].as_str().ok_or(STALE)?);
        changes.push(data_changed(app, &req.id, req.revision, json!({}), value));
    }
    Ok(Value::Array(changes))
}

// Notify open views at commit time, independently of the next model response.
// Document changes carry opaque IDs. Only host-verified folder operations
// also carry their workspace-relative directory change.
pub(super) fn data_changed(
    app: &AppHandle,
    plugin: &str,
    revision: u32,
    documents: Value,
    effect: &Value,
) -> Value {
    let ids: Vec<_> = effect["affectedIds"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|s| s.len() <= 256)
        .take(100)
        .collect();
    // Return the same notification to the initiator. It may arrive before or
    // after the window event. Never use a ticket or an undo token as its ID.
    let mut change = json!({
        "changeId": next_file_id(), "pluginId": plugin, "revision": revision,
        "documents": documents, "affectedIds": ids,
    });
    if let Some(kind) = effect["changeType"]
        .as_str()
        .filter(|s| matches!(*s, "create" | "update" | "delete"))
    {
        change["changeType"] = json!(kind);
    }
    publish_change(app, change)
}

pub(super) fn publish_change(app: &AppHandle, change: Value) -> Value {
    let _ = app.emit("beam://agent-data-change", &change);
    change
}

#[tauri::command]
#[specta::specta]
pub async fn agent_request(
    app: AppHandle,
    window: WebviewWindow,
    request: String,
) -> Result<String, String> {
    if request.len() > 12 * 1024 * 1024 {
        return Err("The proposed change is too large.".into());
    }
    let req: Request = serde_json::from_str(&request).map_err(crate::error_message)?;
    if req.op.starts_with("search.") {
        return web_search::request(&app, window.label(), &req.op, req.value, &req.profile).await;
    }
    if req.op == "open" {
        let cmd = req.value["command"].as_str().ok_or(STALE)?;
        let title = {
            let index = app.state::<Index>();
            let db = index.db.lock().unwrap();
            if !permitted(&db, &req.id)? {
                return Err(STALE.into());
            }
            let registry = app.state::<Registry>();
            let config = registry.config.read().unwrap();
            if req.id == AI_ID || config.enabled_plugin(AI_ID).is_none() {
                return Err(STALE.into());
            }
            let p = config.session(&req.id, req.revision).ok_or(STALE)?;
            p.enabled_command(cmd, &config).ok_or(STALE)?.name.clone()
        };
        let outcome = crate::plugins::run_command(
            app.clone(),
            Invocation {
                registration: None,
                id: crate::plugins::command_id(&req.id, cmd),
                version: req.revision,
                action: "run".into(),
                query: title,
                scope: SearchScope::All,
                argument: req.value["argument"]
                    .as_str()
                    .map(|s| s.chars().take(256).collect()),
            },
        )
        .await?;
        if let crate::plugins::Outcome::OpenView {
            plugin_id,
            command_id,
            title,
            icon,
            argument,
        } = outcome
        {
            crate::show_launcher(&app, false);
            app.emit_to(
                "main",
                "beam://plugin-open",
                json!({"pluginId":plugin_id,"commandId":command_id,
                "title":title,"icon":icon,"argument":argument}),
            )
            .map_err(crate::error_message)?;
        }
        return Ok("null".into());
    }
    let label = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let result = match req.op.as_str() {
            "status" | "enable" | "integration" | "clear" => status(&app, &req, &label)?,
            op if op.starts_with("history.") => history::request(&app, &label, op, &req.value)?,
            "compareSet" => storage_change(&app, &req, &req.value)?,
            _ => {
                check_access(&app, &req)?;
                let target = (
                    req.id.clone(),
                    req.revision,
                    req.profile.clone(),
                    req.source.clone(),
                );
                match req.op.as_str() {
                    "check" => Value::Null,
                    "workspace" => workspace::agent_read(&app, &req.id, req.revision, req.value)?,
                    "folder" => {
                        workspace::agent_folder(&app, &req.id, req.revision, &req.value, false)?
                    }
                    "stage" => {
                        let mut pending = PENDING.lock().unwrap();
                        pending.retain(|_, t| {
                            !matches!(t.change, Change::Proposal(_))
                                || t.created.elapsed() < Duration::from_secs(600)
                        });
                        if pending
                            .values()
                            .filter(|t| matches!(t.change, Change::Proposal(_)))
                            .count()
                            >= 48
                        {
                            return Err("Too many pending changes.".into());
                        }
                        let ticket = next_file_id();
                        pending.insert(
                            ticket.clone(),
                            Ticket {
                                created: Instant::now(),
                                window: label,
                                change: Change::Proposal(req.value),
                                target,
                            },
                        );
                        json!(ticket)
                    }
                    "commit" | "commitLinked" | "cancel" | "undo" => {
                        let primary = if req.op == "commitLinked" {
                            &req.value["destination"]
                        } else {
                            &req.value
                        };
                        let ticket = {
                            let mut pending = PENDING.lock().unwrap();
                            let key = primary.as_str().ok_or(STALE)?;
                            let ticket = pending.get(key).ok_or(STALE)?;
                            if ticket.window != label || ticket.target != target {
                                return Err(STALE.into());
                            }
                            pending.remove(key).unwrap()
                        };
                        match (req.op.as_str(), ticket.change) {
                            ("cancel", _) => Value::Null,
                            ("undo", Change::LinkedUndo(effect, other)) => {
                                linked(&app, &req, &effect, &other)?
                            }
                            ("undo", Change::StorageUndo(effect)) => {
                                storage_change(&app, &req, &effect)?;
                                data_changed(&app, &req.id, req.revision, json!({}), &effect)
                            }
                            ("undo", Change::WorkspaceUndo(undo)) => {
                                undo.run(&app, &req.id, req.revision)?
                            }
                            ("commit" | "commitLinked", Change::Proposal(mut effect))
                                if ticket.created.elapsed() < Duration::from_secs(600) =>
                            {
                                let reversible = effect["undoable"] == true;
                                let (inverse, notification) = if req.op == "commitLinked" {
                                    let other = PENDING
                                        .lock()
                                        .unwrap()
                                        .remove(req.value["source"].as_str().ok_or(STALE)?)
                                        .ok_or(STALE)?;
                                    if other.window != label
                                        || other.created.elapsed() >= Duration::from_secs(600)
                                    {
                                        return Err(STALE.into());
                                    }
                                    let Change::Proposal(value) = other.change else {
                                        return Err(STALE.into());
                                    };
                                    let (id, revision, profile, source) = other.target;
                                    let mut peer = Request {
                                        id,
                                        revision,
                                        profile,
                                        source,
                                        op: "undo".into(),
                                        value,
                                    };
                                    let changes = linked(&app, &req, &effect, &peer)?;
                                    reverse(&mut effect);
                                    let undo = if peer.value["kind"] == "guard" {
                                        Change::StorageUndo(effect)
                                    } else {
                                        reverse(&mut peer.value);
                                        Change::LinkedUndo(effect, Box::new(peer))
                                    };
                                    (Some(undo), changes)
                                } else if effect["kind"] == "storage" {
                                    storage_change(&app, &req, &effect)?;
                                    let change = data_changed(
                                        &app,
                                        &req.id,
                                        req.revision,
                                        json!({}),
                                        &effect,
                                    );
                                    reverse(&mut effect);
                                    (Some(Change::StorageUndo(effect)), change)
                                } else if effect["kind"] == "folder" {
                                    let change = workspace::agent_folder(
                                        &app,
                                        &req.id,
                                        req.revision,
                                        &effect,
                                        true,
                                    )?;
                                    (None, change)
                                } else {
                                    let (undo, change) = workspace::agent_write(
                                        &app,
                                        &req.id,
                                        req.revision,
                                        effect,
                                    )?;
                                    (undo.map(Change::WorkspaceUndo), change)
                                };
                                let token = if let Some(change) = inverse.filter(|_| reversible) {
                                    let mut pending = PENDING.lock().unwrap();
                                    // Bound memory even if a webview terminates without cleanup.
                                    if pending.len() >= 96 {
                                        if let Some(key) = pending
                                            .iter()
                                            .filter(|(_, t)| {
                                                !matches!(t.change, Change::Proposal(_))
                                            })
                                            .min_by_key(|(_, t)| t.created)
                                            .map(|(key, _)| key.clone())
                                        {
                                            pending.remove(&key);
                                        }
                                    }
                                    let token = next_file_id();
                                    pending.insert(
                                        token.clone(),
                                        Ticket {
                                            created: Instant::now(),
                                            window: label,
                                            change,
                                            target,
                                        },
                                    );
                                    Some(token)
                                } else {
                                    None
                                };
                                json!({ "token": token, "change": notification })
                            }
                            _ => return Err(STALE.into()),
                        }
                    }
                    _ => return Err("Unknown agent operation.".into()),
                }
            }
        };
        Ok(result.to_string())
    })
    .await
    .map_err(crate::error_message)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chat_can_toggle_tools_but_only_settings_can_clear_history() {
        let db = crate::db::Database::open(Path::new(":memory:")).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let mut plugins = vec![];
        for (id, source) in [
            (AI_ID, PluginSource::Builtin),
            ("fixture", PluginSource::User),
            ("plain", PluginSource::User),
        ] {
            let path = dir.path().join(id);
            super::super::tests::write_sample_plugin(&path, id, id, "dist/index.js");
            let mut plugin = load_plugin_dir(&path, source).unwrap();
            plugin.manifest.tools = id == "fixture";
            plugin.manifest.presentation = Some(serde_json::from_value(json!({
                "mode": "detachable", "newTabCommand": "list", "openTabCommand": "list",
                "window": {"layout": "tabs", "width": 900, "height": 720, "minWidth": 560, "minHeight": 420}
            })).unwrap());
            plugins.push(plugin);
        }
        let mut config = Config::from_snapshot(&db.0, plugins, vec![]).unwrap();
        let allowed = |config: &Config, label: &str, op: &str, id: &str| {
            let req = serde_json::from_value(json!({"op": op, "id": id, "value": true})).unwrap();
            can_change_access(label, &req, config, &db).unwrap()
        };
        for label in ["main", "editor-ai-chat", "editor-fixture"] {
            assert!(allowed(&config, label, "enable", ""));
            assert!(!allowed(&config, label, "integration", "fixture"));
            assert!(!allowed(&config, label, "clear", ""));
        }
        for label in [
            "editor-plain",
            "editor-missing",
            "widget-fixture",
            "reminders",
        ] {
            assert!(!allowed(&config, label, "enable", ""));
        }
        enable_tools_by_default(&db).unwrap();
        for label in ["main", "editor-ai-chat"] {
            assert!(allowed(&config, label, "integration", "fixture"));
            assert!(!allowed(&config, label, "integration", "plain"));
        }
        assert!(!allowed(
            &config,
            "editor-fixture",
            "integration",
            "fixture"
        ));
        config.disabled.insert("fixture".into());
        assert!(!allowed(&config, "editor-fixture", "enable", ""));
        config.disabled.insert(AI_ID.into());
        assert!(!allowed(&config, "main", "enable", ""));
        assert!(allowed(&config, "preferences", "clear", ""));
        assert!(allowed(&config, "preferences", "integration", "plain"));
    }

    #[test]
    fn tool_access_requires_global_and_plugin_switches() {
        let db = crate::db::Database::open(Path::new(":memory:")).unwrap();
        assert!(selected(&db, "one").unwrap());
        assert!(!permitted(&db, "one").unwrap());
        db.plugin_kv_set("core", POLICY, "true").unwrap();
        assert!(permitted(&db, "one").unwrap());
        db.plugin_kv_set("core", &integration_key("one"), "false")
            .unwrap();
        assert!(!permitted(&db, "one").unwrap());
        assert!(permitted(&db, "two").unwrap());
        db.plugin_kv_set("core", &integration_key("one"), "true")
            .unwrap();
        assert!(permitted(&db, "one").unwrap());
        db.plugin_kv_set("core", POLICY, "false").unwrap();
        assert!(!permitted(&db, "one").unwrap());
        assert!(selected(&db, "one").unwrap());
    }

    #[test]
    fn discovery_keeps_grouped_commands_and_rejects_user_ai_override() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            builtin_dir: dir.path().join("resources"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let db = crate::db::Database::open(Path::new(":memory:")).unwrap();
        for location in [&paths.user_dir, &paths.builtin_dir] {
            super::super::tests::write_sample_plugin(
                &location.join(AI_ID),
                AI_ID,
                "Chat",
                "dist/index.js",
            );
        }
        let fixture = paths.user_dir.join("fixture");
        super::super::tests::write_sample_plugin(&fixture, "fixture", "Records", "dist/index.js");
        let file = fixture.join("manifest.json");
        let mut manifest: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        manifest["tools"] = json!(true);
        manifest["aliasGroup"] = json!({"alias":"rec","subcommands":{"list":["list"]}});
        fs::write(file, manifest.to_string()).unwrap();
        db.plugin_kv_set(AI_ID, "chats:test", "history").unwrap();
        let registry = Registry::with_paths(&db, paths).unwrap();
        let config = registry.config.read().unwrap();
        assert!(config.plugin_errors.is_empty());
        assert_eq!(config.plugins.len(), 2);
        assert!(config
            .plugins
            .iter()
            .any(|p| p.id() == AI_ID && p.source == PluginSource::Builtin));
        assert_eq!(
            db.plugin_kv_get(AI_ID, "chats:test").unwrap().unwrap(),
            "history"
        );
        let provider = config.plugins.iter().find(|p| p.manifest.tools).unwrap();
        assert_eq!(available_commands(provider, &config).len(), 1);
        assert!(!source_id(&db, provider).unwrap().is_empty());
        fs::write(&provider.entry_path, "changed").unwrap();
        assert!(provider.read_bundle_code().is_err());
    }
}
