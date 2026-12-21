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

struct Ticket {
    created: Instant,
    window: String,
    effect: Value,
    target: (String, u32, String),
}

static PENDING: LazyLock<Mutex<HashMap<String, Ticket>>> = LazyLock::new(Default::default);

fn context(config: &Config) -> String {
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

fn grant_key(id: &str) -> String {
    format!("agent.grant.{id}")
}

// Bind grants to the loaded worker and the actual data source. Never send
// local folder paths to the webview or the model as part of discovery.
fn source_id(db: &crate::db::Database, plugin: &DynamicPlugin) -> Result<String, String> {
    use rusqlite::OptionalExtension;
    use sha2::{Digest, Sha256};
    let Some(code) = plugin.tool_identity() else {
        return Ok(String::new());
    };
    let root: Option<String> =
        db.0.query_row(
            "SELECT root FROM note_grants WHERE plugin=?1 AND fingerprint=?2",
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

fn integration_key(id: &str) -> String {
    format!("agent.integration.{id}")
}

// Absence means selected, including newly discovered plugins. The global
// policy and grants remain independent of this preference.
fn selected(db: &crate::db::Database, id: &str) -> Result<bool, String> {
    Ok(db
        .plugin_kv_get("core", &integration_key(id))
        .map_err(crate::error_message)?
        .as_deref()
        != Some("false"))
}

fn permitted(db: &crate::db::Database, id: &str) -> Result<bool, String> {
    Ok(db
        .plugin_kv_get("core", POLICY)
        .map_err(crate::error_message)?
        .as_deref()
        == Some("true")
        && selected(db, id)?)
}

fn check_access(app: &AppHandle, req: &Request) -> Result<(), String> {
    let db = app.state::<Index>();
    let db = db.db.lock().unwrap();
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    if !config
        .plugins
        .iter()
        .any(|p| p.id() == AI_ID && config.enabled(p) && p.source == PluginSource::Builtin)
        || context(&config) != req.profile
        || !config.plugins.iter().any(|p| {
            p.id() == req.id
                && p.manifest.tools
                && config.enabled(p)
                && p.fingerprint == req.revision
                && source_id(&db, p).as_ref() == Ok(&req.source)
        })
        || !permitted(&db, &req.id)?
        || db
            .plugin_kv_get("core", &grant_key(&req.id))
            .map_err(crate::error_message)?
            != Some(req.source.clone())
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
                .get(&p.command_full_id(&cmd.id))
                .is_none_or(|c| c.enabled)
        })
        .map(|cmd| json!({"id":cmd.id,"title":cmd.name,"argument":cmd.accepts_argument}))
        .collect()
}

fn status(app: &AppHandle, req: &Request) -> Result<Value, String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    let profile = context(&config);
    let ai = config
        .plugins
        .iter()
        .find(|p| p.id() == AI_ID && p.source == PluginSource::Builtin)
        .ok_or(STALE)?;
    let mut providers = vec![];
    for p in config
        .plugins
        .iter()
        .filter(|p| p.id() != AI_ID && config.enabled(*p))
    {
        let commands = available_commands(p, &config);
        if commands.is_empty() {
            continue;
        }
        let key = grant_key(p.id());
        let source = source_id(&db, p)?;
        if req.op == "integration" && req.id == p.id() {
            if req.revision != p.fingerprint {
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
        if req.op == "grant"
            && req.id == p.id()
            && req.revision == p.fingerprint
            && p.manifest.tools
            && req.profile == profile
            && req.source == source
        {
            if req.value == true {
                if !config.enabled(ai) || !permitted(&db, p.id())? {
                    return Err(STALE.into());
                }
                db.plugin_kv_set("core", &key, &source)
                    .map_err(crate::error_message)?;
            } else {
                db.plugin_kv_remove("core", &key)
                    .map_err(crate::error_message)?;
            }
        }
        let allowed = p.manifest.tools
            && db
                .plugin_kv_get("core", &key)
                .map_err(crate::error_message)?
                .as_deref()
                == Some(source.as_str());
        providers.push(json!({
            "id":p.id(), "name":p.name(), "icon":p.manifest.icon, "description":p.manifest.description,
            "tools":p.manifest.tools, "commands":commands, "selected":selected(&db,p.id())?,
            "revision":p.fingerprint, "source":source, "allowed":allowed
        }));
    }
    if req.op == "enable" {
        db.plugin_kv_set(
            "core",
            POLICY,
            if req.value == true { "true" } else { "false" },
        )
        .map_err(crate::error_message)?;
    }
    if req.op == "clear" {
        if config.enabled(ai) {
            return Err("Disable AI Chat before clearing its history.".into());
        }
        db.0.execute(
            "DELETE FROM plugin_kv WHERE plugin_id=?1 AND key LIKE 'chats:%'",
            [AI_ID],
        )
        .map_err(crate::error_message)?;
    }
    if req.op != "status" {
        if matches!(req.op.as_str(), "integration" | "grant") {
            if req.value != true {
                PENDING
                    .lock()
                    .unwrap()
                    .retain(|_, ticket| ticket.target.0 != req.id);
            }
        } else {
            PENDING.lock().unwrap().clear();
        }
        let _ = app.emit("beam://agent-settings", ());
    }
    let enabled = config.enabled(ai)
        && db
            .plugin_kv_get("core", POLICY)
            .map_err(crate::error_message)?
            .as_deref()
            == Some("true");
    Ok(
        json!({"enabled":enabled,"profile":profile,"providers":providers,
        "model":config.options.get(AI_ID,"model"),"endpoint":config.options.get(AI_ID,"endpoint")}),
    )
}

fn storage_change(app: &AppHandle, req: &Request, effect: &Value) -> Result<Value, String> {
    let key = effect["key"]
        .as_str()
        .filter(|k| !k.is_empty() && k.len() <= 128)
        .ok_or(STALE)?;
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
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
        Value::String(v) if v.len() <= MAX_KV_VALUE_BYTES => db.plugin_kv_set(&req.id, key, v),
        Value::Null if effect.get("after").is_some() => db.plugin_kv_remove(&req.id, key),
        _ => return Err("Invalid data or storage limit exceeded.".into()),
    }
    .map_err(crate::error_message)?;
    Ok(Value::Null)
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
    if matches!(req.op.as_str(), "enable" | "integration" | "clear")
        && window.label() != "preferences"
    {
        return Err("Open AI settings to change access.".into());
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
            if !config
                .plugins
                .iter()
                .any(|p| p.id() == AI_ID && config.enabled(p))
            {
                return Err(STALE.into());
            }
            let p = config
                .plugins
                .iter()
                .find(|p| {
                    p.id() == req.id
                        && p.fingerprint == req.revision
                        && p.id() != AI_ID
                        && config.enabled(*p)
                })
                .ok_or(STALE)?;
            p.manifest
                .commands
                .iter()
                .find(|c| c.id == cmd)
                .ok_or(STALE)?
                .name
                .clone()
        };
        let outcome = crate::plugins::run_command(
            app.clone(),
            Invocation {
                id: format!("beam.{}/{}", req.id, cmd),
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
                "beam://agent-open",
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
            "status" | "enable" | "integration" | "grant" | "clear" => status(&app, &req)?,
            "compareSet" => storage_change(&app, &req, &req.value)?,
            _ => {
                check_access(&app, &req)?;
                let target = (req.id.clone(), req.revision, req.profile.clone());
                match req.op.as_str() {
                    "check" => Value::Null,
                    "folder" => {
                        notes::agent_folder(&app, &req.id, req.revision, &req.value, false)?
                    }
                    "stage" => {
                        let mut pending = PENDING.lock().unwrap();
                        pending.retain(|_, t| t.created.elapsed() < Duration::from_secs(600));
                        if pending.len() >= 48 {
                            return Err("Too many pending changes.".into());
                        }
                        let ticket = next_file_id();
                        pending.insert(
                            ticket.clone(),
                            Ticket {
                                created: Instant::now(),
                                window: label,
                                effect: req.value,
                                target,
                            },
                        );
                        json!(ticket)
                    }
                    "commit" | "cancel" => {
                        let ticket = PENDING
                            .lock()
                            .unwrap()
                            .remove(req.value.as_str().ok_or(STALE)?)
                            .ok_or(STALE)?;
                        if ticket.window != label
                            || ticket.target != target
                            || ticket.created.elapsed() >= Duration::from_secs(600)
                        {
                            return Err(STALE.into());
                        }
                        let effect = ticket.effect;
                        if req.op == "cancel" {
                            Value::Null
                        } else if effect["kind"] == "storage" {
                            storage_change(&app, &req, &effect)?
                        } else if effect["kind"] == "folder" {
                            notes::agent_folder(&app, &req.id, req.revision, &effect, true)?
                        } else {
                            notes::agent_write(&app, &req.id, req.revision, effect)?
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
    fn plugin_selection_is_global_and_separate_from_grants() {
        let db = crate::db::Database::open(Path::new(":memory:")).unwrap();
        assert!(selected(&db, "one").unwrap());
        assert!(!permitted(&db, "one").unwrap());
        db.plugin_kv_set("core", POLICY, "true").unwrap();
        db.plugin_kv_set("core", &grant_key("one"), "approved")
            .unwrap();
        db.plugin_kv_set("core", &integration_key("one"), "false")
            .unwrap();
        assert!(!permitted(&db, "one").unwrap());
        assert!(permitted(&db, "two").unwrap());
        db.plugin_kv_set("core", &integration_key("one"), "true")
            .unwrap();
        assert!(permitted(&db, "one").unwrap());
        assert_eq!(
            db.plugin_kv_get("core", &grant_key("one"))
                .unwrap()
                .as_deref(),
            Some("approved")
        );
    }

    #[test]
    fn discovery_keeps_grouped_commands_and_ignores_legacy_ai_override() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PluginPaths {
            bundled_dir: dir.path().join("bundled"),
            user_dir: dir.path().join("user"),
            data_dir: dir.path().join("data"),
        };
        let db = crate::db::Database::open(Path::new(":memory:")).unwrap();
        for location in [&paths.user_dir, &paths.bundled_dir] {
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
