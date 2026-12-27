//! Search is a built-in chat capability. Settings choose the destination;
//! the model supplies only a query. No provider credentials enter a worker.
use super::{agent, network, AppHandle, Emitter, Index, Manager, AI_ID};
use crate::{
    ai::{validate_source, Reader},
    db::Database,
    error_message,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use tauri::Url;

const KEY: &str = "agent.webSearch";
const STALE: &str = "Web search settings changed. Try again.";
const INVALID: &str = "Invalid web search settings.";
const BAD_RESPONSE: &str = "The provider returned an invalid search response.";

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Provider {
    Brave,
    Tavily,
    Exa,
    Custom,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Format {
    Brave,
    Tavily,
    Exa,
    Searxng,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Custom {
    url: String,
    format: Format,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    #[serde(default)]
    enabled: bool,
    active: Option<Provider>,
    custom: Option<Custom>,
    keys: Vec<Provider>,
    revision: u32,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Change {
    Toggle { enabled: bool, revision: u32 },
    Configure(Edit),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    provider: Provider,
    custom: Option<Custom>,
    // Absent retains a saved key. Clearing a masked key forgets it.
    key: Option<String>,
    revision: u32,
}

impl Provider {
    fn slot(self) -> &'static str {
        match self {
            Self::Brave => "search:brave",
            Self::Tavily => "search:tavily",
            Self::Exa => "search:exa",
            Self::Custom => "search:custom",
        }
    }

    fn target(self, custom: Option<&Custom>) -> Result<(Url, Format), String> {
        let (raw, format) = match self {
            Self::Brave => (
                "https://api.search.brave.com/res/v1/web/search",
                Format::Brave,
            ),
            Self::Tavily => ("https://api.tavily.com/search", Format::Tavily),
            Self::Exa => ("https://api.exa.ai/search", Format::Exa),
            Self::Custom => {
                let config = custom.ok_or(INVALID)?;
                (config.url.as_str(), config.format)
            }
        };
        let url = network::configured_url(raw)?;
        if url.scheme() != "https" && !network::loopback(&url) {
            return Err("Use HTTPS or a local loopback address for web search.".into());
        }
        Ok((url, format))
    }
}

fn load(db: &Database) -> Result<Settings, String> {
    db.plugin_kv_get("core", KEY)
        .map_err(error_message)?
        .map(|v| serde_json::from_str(&v).map_err(|_| INVALID.to_owned()))
        .transpose()
        .map(Option::unwrap_or_default)
}

pub(super) fn status(db: &Database) -> Result<Value, String> {
    let s = load(db)?;
    let Some(provider) = s.active.filter(|_| s.enabled) else {
        return Ok(Value::Null);
    };
    let (url, _) = provider.target(s.custom.as_ref())?;
    Ok(json!({"provider": provider, "host": url.host_str(), "revision": s.revision}))
}

pub(in crate::plugins) fn clear_keys(db: &Database) -> Result<(), String> {
    for provider in load(db)?.keys {
        network::disconnect(AI_ID, provider.slot())?;
    }
    Ok(())
}

fn binding(url: &Url, format: Format) -> String {
    format!("{format:?} {url}\n")
}

fn save(db: &Database, mut s: Settings, change: Change) -> Result<Settings, String> {
    match change {
        Change::Toggle { enabled, revision } if s.revision == revision => s.enabled = enabled,
        Change::Configure(edit) if s.revision == edit.revision => configure(&mut s, edit)?,
        _ => return Err(STALE.into()),
    }
    // Changing access invalidates in-flight results without touching any credentials.
    s.revision = s.revision.wrapping_add(1);
    db.plugin_kv_set("core", KEY, &json!(s).to_string())
        .map_err(error_message)?;
    Ok(s)
}

fn configure(s: &mut Settings, edit: Edit) -> Result<(), String> {
    let provider = edit.provider;
    let (url, format) = provider.target(edit.custom.as_ref())?;
    let saved = s.keys.contains(&provider);
    let changed = provider == Provider::Custom && edit.custom != s.custom;
    if let Some(raw) = edit.key.as_deref() {
        let key = raw.trim();
        if (!raw.is_empty() && key.is_empty())
            || key.len() > 2048
            || !key.bytes().all(|b| b.is_ascii_graphic())
        {
            return Err("Invalid search API key.".into());
        }
        if !key.is_empty() {
            network::grant(
                AI_ID,
                provider.slot(),
                "save",
                &(binding(&url, format) + key),
            )?;
            if !saved {
                s.keys.push(provider);
            }
        } else if saved {
            network::disconnect(AI_ID, provider.slot())?;
            s.keys.retain(|p| *p != provider);
        }
    } else if changed && saved {
        return Err("Save a key for the new endpoint or leave the field empty.".into());
    }
    if provider == Provider::Custom {
        s.custom = edit.custom;
        s.active = Some(provider);
    } else if s.keys.contains(&provider) {
        s.active = Some(provider);
    } else if saved {
        if s.active == Some(provider) {
            s.active = None;
        }
    } else {
        return Err("Enter a search API key.".into());
    }
    Ok(())
}

fn read_key(
    s: &Settings,
    provider: Provider,
    url: &Url,
    format: Format,
) -> Result<Option<String>, String> {
    if !s.keys.contains(&provider) {
        return if provider == Provider::Custom {
            Ok(None)
        } else {
            Err(INVALID.into())
        };
    }
    let credential = network::grant(AI_ID, provider.slot(), "get", "")?;
    credential
        .as_deref()
        .and_then(|entry| entry.strip_prefix(&binding(url, format)))
        .filter(|key| !key.is_empty())
        .map(|key| Some(key.to_string()))
        .ok_or_else(|| "Save the search API key again.".into())
}

fn make_request(
    mut url: Url,
    format: Format,
    key: Option<&str>,
    query: &str,
) -> Result<reqwest::RequestBuilder, String> {
    let client = network::endpoint_client(&url, "10", "Automatic", "")?;
    let request = match format {
        Format::Brave => {
            url.query_pairs_mut().extend_pairs([("q",query),("count","5"),("text_decorations","false")]);
            client.get(url)
        },
        Format::Tavily => client.post(url).json(&json!({
            "query":query,"search_depth":"basic","max_results":5,"include_answer":false,"include_raw_content":false
        })),
        Format::Exa => client.post(url).json(&json!({"query":query,"numResults":5,"contents":{"highlights":true}})),
        Format::Searxng => client.post(url).header("Content-Type", "application/x-www-form-urlencoded")
            .body(format!("q={}&format=json", percent_encoding::utf8_percent_encode(query, percent_encoding::NON_ALPHANUMERIC))),
    };
    Ok(match (format, key) {
        (_, None) => request,
        (Format::Brave, Some(key)) => request.header("X-Subscription-Token", key),
        (Format::Exa, Some(key)) => request.header("x-api-key", key),
        (_, Some(key)) => request.bearer_auth(key),
    })
}

fn results(format: Format, body: &Value) -> Result<Value, String> {
    let rows = match format {
        Format::Brave
            if body["query"]["more_results_available"] == false && body["web"].is_null() =>
        {
            return Ok(json!([]))
        }
        Format::Brave => &body["web"]["results"],
        _ => &body["results"],
    };
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for row in rows.as_array().ok_or(BAD_RESPONSE)? {
        let Some(mut url) = row["url"].as_str().and_then(|s| Url::parse(s).ok()) else {
            continue;
        };
        url.set_fragment(None);
        if url.as_str().len() > 2048
            || validate_source(&url).is_err()
            || !seen.insert(url.to_string())
        {
            continue;
        }
        let title: String = row["title"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| url.host_str().unwrap_or_default())
            .chars()
            .take(200)
            .collect();
        let snippet = match format {
            Format::Exa => row["highlights"]
                .as_array()
                .map(|highlights| {
                    highlights
                        .iter()
                        .filter_map(Value::as_str)
                        .take(3)
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_else(|| row["text"].as_str().unwrap_or_default().to_string()),
            Format::Brave => row["description"].as_str().unwrap_or_default().to_string(),
            _ => row["content"].as_str().unwrap_or_default().to_string(),
        };
        let date = ["publishedDate", "published_date", "page_age"]
            .iter()
            .find_map(|field| row[*field].as_str())
            .filter(|s| s.len() <= 64);
        items.push(json!({"title":title,"url":url.as_str(),"snippet":snippet.chars().take(800).collect::<String>(),"date":date}));
        if items.len() == 5 {
            break;
        }
    }
    Ok(Value::Array(items))
}

async fn fetch(request: reqwest::RequestBuilder, format: Format) -> Result<Value, String> {
    let mut response = request
        .send()
        .await
        .map_err(|_| "Could not reach the search provider.")?;
    match response.status().as_u16() {
        200..=299 => (),
        401 | 403 => return Err("Check the search API key and access permissions.".into()),
        429 => return Err("Search rate limit reached. Try again later.".into()),
        _ => return Err("Search provider unavailable.".into()),
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| BAD_RESPONSE)? {
        if body.len() + chunk.len() > 512 * 1024 {
            return Err(BAD_RESPONSE.into());
        }
        body.extend_from_slice(&chunk);
    }
    results(
        format,
        &serde_json::from_slice(&body).map_err(|_| BAD_RESPONSE)?,
    )
}

fn current(app: &AppHandle, profile: &str, revision: u32, test: bool) -> Result<Settings, String> {
    if !test {
        agent::reader_model(app, &format!("chats:{profile}"))?;
    }
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let settings = load(&db)?;
    if !settings.enabled || settings.revision != revision || (!test && !agent::tools_enabled(&db)?)
    {
        return Err(STALE.into());
    }
    Ok(settings)
}

pub(super) async fn request(
    app: &AppHandle,
    label: &str,
    op: &str,
    value: Value,
    profile: &str,
) -> Result<String, String> {
    let preferences = label == crate::preferences::WINDOW_LABEL;
    if preferences && matches!(op, "search.settings" | "search.save") {
        let app = app.clone();
        let write = op == "search.save";
        return tauri::async_runtime::spawn_blocking(move || {
            let index = app.state::<Index>();
            let db = index.db.lock().unwrap();
            let mut settings = load(&db)?;
            if write {
                settings = save(
                    &db,
                    settings,
                    serde_json::from_value(value).map_err(|_| INVALID)?,
                )?;
                let _ = app.emit("beam://agent-settings", ());
            }
            Ok(json!(settings).to_string())
        })
        .await
        .map_err(error_message)?;
    }
    let test = preferences && op == "search.test";
    if !test
        && (op != "search.run"
            || !(label == "main" || label.starts_with(crate::editor_windows::PREFIX)))
    {
        return Err("Open Beam AI settings to configure web search.".into());
    }
    let request_id = value["requestId"]
        .as_str()
        .filter(|s| s.len() <= 64)
        .ok_or(INVALID)?;
    let revision: u32 = serde_json::from_value(value["revision"].clone()).map_err(|_| INVALID)?;
    let query = if test {
        "weather"
    } else {
        value["query"].as_str().unwrap_or_default().trim()
    };
    if query.is_empty() || query.chars().count() > 400 || query.chars().any(char::is_control) {
        return Err("Invalid search query.".into());
    }
    let query = query.to_owned();
    let s = current(app, profile, revision, test)?;
    let provider = s
        .active
        .ok_or("Configure Web Search in Beam AI settings.")?;
    let (url, format) = provider.target(s.custom.as_ref())?;
    let reader = app.state::<Reader>();
    let result = reader
        .run(label, request_id.into(), async {
            let request = tauri::async_runtime::spawn_blocking(move || {
                let key = read_key(&s, provider, &url, format)?;
                make_request(url, format, key.as_deref(), &query)
            })
            .await
            .map_err(error_message)??;
            current(app, profile, revision, test)?;
            fetch(request, format).await
        })
        .await?;
    current(app, profile, revision, test)?;
    Ok(if test {
        "true".into()
    } else {
        result.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_format_and_credentials_are_bound_to_the_selected_provider() {
        for (provider, header, expected) in [
            (Provider::Brave, "x-subscription-token", "test-key"),
            (Provider::Tavily, "authorization", "Bearer test-key"),
            (Provider::Exa, "x-api-key", "test-key"),
        ] {
            let (url, format) = provider.target(None).unwrap();
            let req = make_request(url, format, Some("test-key"), "hello & world")
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(req.headers()[header], expected);
            assert!(!req.url().as_str().contains("test-key"));
            if provider == Provider::Brave {
                assert_eq!(req.url().query_pairs().next().unwrap().1, "hello & world");
            } else {
                let body: Value =
                    serde_json::from_slice(req.body().unwrap().as_bytes().unwrap()).unwrap();
                assert_eq!(body["query"], "hello & world");
                assert!(!body.to_string().contains("test-key"));
            }
        }
        let url = Url::parse("http://127.0.0.1:8080/search").unwrap();
        let req = make_request(url.clone(), Format::Searxng, None, "a&b")
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(
            req.body().unwrap().as_bytes().unwrap(),
            b"q=a%26b&format=json"
        );
        assert!(req.headers().get("authorization").is_none());
        assert_ne!(binding(&url, Format::Tavily), binding(&url, Format::Exa));
        assert_ne!(
            binding(&url, Format::Tavily),
            binding(&url.join("/other").unwrap(), Format::Tavily)
        );
    }

    #[test]
    fn custom_settings_validate_endpoints_and_keep_credentials_out_of_sqlite() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        assert!(status(&db).unwrap().is_null());
        let mut saved = load(&db).unwrap();
        saved.keys.push(Provider::Brave);
        assert!(matches!(save(&db, saved, Change::Configure(Edit {
            provider: Provider::Brave, custom: None, key: Some("   ".into()), revision: 0,
        })), Err(message) if message == "Invalid search API key."));
        let edit = |url: &str| {
            Change::Configure(Edit {
                provider: Provider::Custom,
                custom: Some(Custom {
                    url: url.into(),
                    format: Format::Searxng,
                }),
                revision: 0,
                key: None,
            })
        };
        for url in [
            "http://public.example/search",
            "https://name:key@example.org/api",
            "https://example.org/api?key=secret",
            "file:///secret",
        ] {
            assert!(save(&db, load(&db).unwrap(), edit(url)).is_err());
        }
        let saved = save(
            &db,
            load(&db).unwrap(),
            edit("http://localhost:8080/search"),
        )
        .unwrap();
        assert_eq!(saved.active, Some(Provider::Custom));
        assert!(saved.keys.is_empty());
        assert!(status(&db).unwrap().is_null());
        assert!(save(&db, saved, edit("https://other.example/search")).is_err());
    }

    #[test]
    fn search_requires_opt_in_and_keeps_provider_and_keys_when_switched_off() {
        let db = Database::open(std::path::Path::new(":memory:")).unwrap();
        let initial = load(&db).unwrap();
        assert!(!initial.enabled);
        let edit = |value| serde_json::from_value::<Change>(value).unwrap();
        let mut saved = save(
            &db,
            initial,
            edit(json!({
                "revision":0, "provider":"custom",
                "custom":{"url":"http://localhost:8080/search","format":"searxng"}
            })),
        )
        .unwrap();
        saved.keys.push(Provider::Brave);
        let toggle =
            |enabled: bool, revision: u32| edit(json!({"enabled":enabled,"revision":revision}));
        save(&db, saved, toggle(true, 1)).unwrap();
        assert_eq!(status(&db).unwrap()["host"], "localhost");
        save(&db, load(&db).unwrap(), toggle(false, 2)).unwrap();
        let disabled = load(&db).unwrap();
        assert!(!disabled.enabled);
        assert!(status(&db).unwrap().is_null());
        assert_eq!(disabled.active, Some(Provider::Custom));
        assert_eq!(disabled.keys, vec![Provider::Brave]);
        assert!(save(&db, disabled, toggle(true, 2)).is_err());
        save(&db, load(&db).unwrap(), toggle(true, 3)).unwrap();
        assert_eq!(status(&db).unwrap()["host"], "localhost");
    }

    #[test]
    fn adapters_normalize_bound_deduplicate_and_filter_results() {
        let row = json!({"title":"Example","url":"https://example.org/doc#1","highlights":["first","second"],
            "content":"extract","description":"summary","publishedDate":"2026-12-01"});
        let body =
            json!({"results":[{"url":"javascript:void(0)"},{"url":"https://127.0.0.1/"},row,row]});
        for (format, expected) in [
            (Format::Exa, "first second"),
            (Format::Tavily, "extract"),
            (Format::Searxng, "extract"),
            (Format::Brave, "summary"),
        ] {
            let data = if format == Format::Brave {
                json!({"web":body})
            } else {
                body.clone()
            };
            let normalized = results(format, &data).unwrap();
            assert_eq!(
                normalized,
                json!([{"title":"Example","url":"https://example.org/doc","snippet":expected,"date":"2026-12-01"}])
            );
        }
        assert!(results(Format::Tavily, &json!({"error":"private"})).is_err());
        assert_eq!(
            results(
                Format::Brave,
                &json!({"query":{"more_results_available":false}})
            )
            .unwrap(),
            json!([])
        );
        let many: Vec<_> = (0..12)
            .map(|i| json!({"url":format!("https://example.org/{i}"),"content":"x".repeat(2048)}))
            .collect();
        let capped = results(Format::Tavily, &json!({"results":many})).unwrap();
        assert_eq!(capped.as_array().unwrap().len(), 5);
        assert_eq!(capped[0]["snippet"].as_str().unwrap().len(), 800);
    }

    #[tokio::test]
    async fn local_endpoint_returns_hits_and_never_relays_error_bodies() {
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}/search", listener.local_addr().unwrap())).unwrap();
        for (status, body) in [
            (
                "200 OK",
                r#"{"results":[{"title":"Example","url":"https://example.org/","content":"sample"}]}"#,
            ),
            ("429 Too Many Requests", "sensitive upstream error"),
        ] {
            let request = make_request(url.clone(), Format::Searxng, None, "hello world").unwrap();
            let server = async {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut headers = Vec::new();
                while !headers.ends_with(b"\r\n\r\n") {
                    headers.push(stream.read_u8().await.unwrap());
                }
                assert!(headers.starts_with(b"POST /search HTTP/1.1\r\n"));
                let expected = b"q=hello%20world&format=json";
                let mut form = vec![0; expected.len()];
                stream.read_exact(&mut form).await.unwrap();
                assert_eq!(form, expected);
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(response.as_bytes()).await.unwrap();
            };
            let (_, response) = tokio::join!(server, fetch(request, Format::Searxng));
            if status == "200 OK" {
                assert_eq!(response.unwrap()[0]["snippet"], "sample");
            } else {
                assert_eq!(
                    response.unwrap_err(),
                    "Search rate limit reached. Try again later."
                );
            }
        }
    }
}
