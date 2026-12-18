use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;
use tauri::{ipc::Channel, Url};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::oneshot,
};

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OAuthConfig {
    pub domain: String,
    pub authorize_url: String,
    pub token_url: String,
    pub client_id: String,
    pub scopes: Vec<String>,
}

fn domain_valid(domain: &str) -> bool {
    domain.len() <= 253
        && domain.contains('.')
        && domain.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
        && Url::parse(&format!("https://{domain}")).is_ok_and(|u| u.domain() == Some(domain))
}

fn endpoint(raw: &str, domains: &[String]) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "Invalid plugin URL.")?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !domains.iter().any(|d| url.domain() == Some(d.as_str()))
    {
        return Err("Expected HTTPS on a declared plugin domain.".into());
    }
    Ok(url)
}

pub(super) fn validate_network(m: &PluginManifest) -> Result<(), String> {
    let domains = &m.network_domains;
    if m.permissions.contains(&PluginPermission::Network) == domains.is_empty()
        || domains.len() > 16
        || domains.iter().any(|d| !domain_valid(d))
        || domains.iter().collect::<HashSet<_>>().len() != domains.len()
    {
        return Err("Declare network permission and up to 16 distinct networkDomains.".into());
    }
    if let Some(o) = &m.oauth {
        if !domains.contains(&o.domain)
            || o.client_id.trim().is_empty()
            || o.scopes
                .iter()
                .any(|s| s.is_empty() || s.contains(char::is_whitespace))
            || endpoint(&o.authorize_url, domains)?.query().is_some()
            || endpoint(&o.token_url, domains)?.query().is_some()
        {
            return Err("Invalid OAuth configuration.".into());
        }
    }
    Ok(())
}

fn network_plugin(
    app: &AppHandle,
    id: &str,
    session: u32,
    domain: &str,
) -> Result<DynamicPlugin, String> {
    let registry = app.state::<Registry>();
    let config = registry.config.read().unwrap();
    config
        .plugins
        .iter()
        .find(|p| {
            p.manifest.id == id
                && p.fingerprint == session
                && config.enabled(*p)
                && p.has_permission(PluginPermission::Network)
                && p.manifest.network_domains.iter().any(|d| d == domain)
        })
        .cloned()
        .ok_or_else(|| "Network permission missing or session expired.".into())
}

// Grants are scoped to the exact installed bundle. A replacement must be approved again.
fn identity(p: &DynamicPlugin) -> Result<String, String> {
    let mut hash = Sha256::new();
    hash.update(p.fingerprint.to_le_bytes());
    hash.update(p.read_bundle_code()?);
    Ok(URL_SAFE_NO_PAD.encode(hash.finalize()))
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn grant(id: &str, domain: &str, operation: &str, value: &str) -> Result<Option<String>, String> {
    let fail = |_| "Could not access the OS credential store.".to_string();
    let entry =
        keyring::Entry::new("com.x21labs.beam.network", &format!("{id}@{domain}")).map_err(fail)?;
    match operation {
        "save" => entry.set_password(value).map(|_| None).map_err(fail),
        "remove" => match entry.delete_credential() {
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(fail(e)),
        },
        _ => match entry.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(fail(e)),
        },
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn grant(_: &str, _: &str, _: &str, _: &str) -> Result<Option<String>, String> {
    Err("No supported credential store on this platform.".into())
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|_| "Could not initialize HTTPS.".into())
}

fn nonce() -> Result<String, String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Could not start authorization.")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

// Native public clients use a one-time loopback redirect, state and PKCE (S256).
async fn authorize(app: &AppHandle, config: &OAuthConfig) -> Result<String, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(crate::error_message)?;
    let redirect = format!(
        "http://{}/callback",
        listener.local_addr().map_err(crate::error_message)?
    );
    let state = nonce()?;
    let verifier = nonce()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = Url::parse(&config.authorize_url).map_err(crate::error_message)?;
    url.query_pairs_mut().extend_pairs([
        ("response_type", "code"),
        ("client_id", &config.client_id),
        ("scope", &config.scopes.join(" ")),
        ("redirect_uri", &redirect),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Could not open the browser.")?;
    let (mut socket, _) = listener.accept().await.map_err(crate::error_message)?;
    let mut request = Vec::new();
    while request.len() < 8192 && !request.ends_with(b"\r\n") {
        request.push(socket.read_u8().await.map_err(crate::error_message)?);
    }
    let line = std::str::from_utf8(&request).map_err(|_| "Invalid callback.")?;
    let query = line
        .strip_prefix("GET /callback?")
        .and_then(|s| s.split_once(" HTTP/"))
        .ok_or("Invalid callback.")?
        .0;
    let mut response = Url::parse(&redirect).map_err(crate::error_message)?;
    response.set_query(Some(query));
    let params: HashMap<_, _> = response.query_pairs().collect();
    if !params.get("state").is_some_and(|s| s == &state) {
        return Err("Invalid OAuth state.".into());
    }
    let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to Beam to check your connection.").await;
    drop(socket);
    let code = params.get("code").ok_or("Authorization declined.")?;
    let mut body = Url::parse(&redirect).map_err(crate::error_message)?;
    body.query_pairs_mut().extend_pairs([
        ("grant_type", "authorization_code"),
        ("client_id", &config.client_id),
        ("code", code.as_ref()),
        ("code_verifier", &verifier),
        ("redirect_uri", &redirect),
    ]);
    let mut res = client()?
        .post(&config.token_url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body.query().unwrap_or_default().to_owned())
        .send()
        .await
        .map_err(|_| "Token exchange failed.")?;
    if !res.status().is_success() {
        return Err("Authorization failed.".into());
    }
    let bytes = read_response(&mut res, None, 65536).await?;
    let json: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid token response.")?;
    json["access_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "Missing access token.".into())
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_network_grant(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    domain: String,
    operation: String,
    token: String,
) -> Result<bool, String> {
    if window.label() != "preferences" {
        return Err("Open plugin settings to manage connections.".into());
    }
    let app = window.app_handle();
    let plugin = network_plugin(app, &plugin_id, session, &domain)?;
    let prefix = format!("{}:", identity(&plugin)?);
    let token = match operation.as_str() {
        "status" => {
            return Ok(
                grant(&plugin_id, &domain, "read", "")?.is_some_and(|s| s.starts_with(&prefix))
            )
        }
        "remove" => {
            disconnect(&plugin_id, &domain)?;
            return Ok(false);
        }
        "save" => token,
        "oauth" => {
            let oauth = plugin
                .manifest
                .oauth
                .as_ref()
                .filter(|o| o.domain == domain)
                .ok_or("OAuth unavailable.")?;
            tokio::time::timeout(Duration::from_secs(180), authorize(app, oauth))
                .await
                .map_err(|_| "Authorization expired.")??
        }
        _ => return Err("Unknown connection action.".into()),
    };
    if token.len() > 2048 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("Invalid bearer token.".into());
    }
    network_plugin(app, &plugin_id, session, &domain)?;
    grant(&plugin_id, &domain, "save", &format!("{prefix}{token}"))?;
    Ok(true)
}

struct PendingRequest {
    domain: String,
    cancel: oneshot::Sender<()>,
}

type Requests = HashMap<(String, u32, String), PendingRequest>;
static REQUESTS: LazyLock<Mutex<Requests>> = LazyLock::new(Default::default);

fn disconnect(id: &str, domain: &str) -> Result<(), String> {
    grant(id, domain, "remove", "")?;
    // Dropping the sender also interrupts an active request.
    REQUESTS
        .lock()
        .unwrap()
        .retain(|(owner, _, _), pending| owner != id || pending.domain != domain);
    Ok(())
}

pub(super) fn clear_connections(id: &str, domains: &[String]) {
    for domain in domains {
        if let Err(err) = disconnect(id, domain) {
            eprintln!("Could not remove connection for {id}: {err}");
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn plugin_cancel_http(plugin_id: String, session: u32, request_id: String) {
    if let Some(request) = REQUESTS
        .lock()
        .unwrap()
        .remove(&(plugin_id, session, request_id))
    {
        let _ = request.cancel.send(());
    }
}

async fn read_response(
    response: &mut reqwest::Response,
    channel: Option<&Channel<String>>,
    limit: usize,
) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    let mut sent = 0;
    while let Some(bytes) = response
        .chunk()
        .await
        .map_err(|_| "Response interrupted.")?
    {
        if data.len() + bytes.len() > limit {
            return Err("Response too large.".into());
        }
        data.extend_from_slice(&bytes);
        if let Some(channel) = channel {
            let len = match std::str::from_utf8(&data[sent..]) {
                Ok(text) => text.len(),
                Err(e) if e.error_len().is_none() => e.valid_up_to(),
                _ => return Err("Expected UTF-8 text.".into()),
            };
            if len > 0 {
                channel
                    .send(String::from_utf8_lossy(&data[sent..sent + len]).into_owned())
                    .map_err(|_| "Stream closed.")?;
                sent += len;
            }
        }
    }
    Ok(data)
}

#[derive(Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub struct HttpRequest {
    url: String,
    method: String,
    body: Option<String>,
    stream: bool,
    authenticated: bool,
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_http(
    app: AppHandle,
    plugin_id: String,
    session: u32,
    request_id: String,
    request: HttpRequest,
    on_chunk: Channel<String>,
) -> Result<String, String> {
    let url = Url::parse(&request.url).map_err(|_| "Invalid URL.")?;
    let domain = url.domain().ok_or("Expected domain.")?;
    let plugin = network_plugin(&app, &plugin_id, session, domain)?;
    endpoint(&request.url, &plugin.manifest.network_domains)?;
    if request.url.len() > 8192 || request.body.as_ref().is_some_and(|s| s.len() > 1024 * 1024) {
        return Err("Request too large.".into());
    }
    let key = (plugin_id.clone(), session, request_id);
    let (tx, rx) = oneshot::channel();
    {
        let mut pending = REQUESTS.lock().unwrap();
        if pending.len() >= 16 || pending.contains_key(&key) {
            return Err("Too many active requests.".into());
        }
        pending.insert(
            key.clone(),
            PendingRequest {
                domain: domain.to_owned(),
                cancel: tx,
            },
        );
    }
    let run = async {
        let saved = grant(&plugin_id, domain, "read", "")?;
        let prefix = format!("{}:", identity(&plugin)?);
        let token = saved
            .as_deref()
            .and_then(|s| s.strip_prefix(&prefix))
            .ok_or("Allow this domain in plugin settings first.")?;
        let client = client()?;
        let mut builder = match request.method.as_str() {
            "GET" if request.body.is_none() => client.get(url.clone()),
            "POST" => client
                .post(url.clone())
                .header("Content-Type", "application/json")
                .body(request.body.unwrap_or_default()),
            _ => return Err("Expected GET or POST.".into()),
        };
        if request.authenticated {
            if token.is_empty() {
                return Err("Connect an account in plugin settings first.".into());
            }
            builder = builder.bearer_auth(token);
        }
        network_plugin(&app, &plugin_id, session, domain)?;
        let mut response = builder
            .send()
            .await
            .map_err(|_| "Plugin HTTPS request failed.")?;
        let status = response.status().as_u16();
        let bytes = read_response(
            &mut response,
            request.stream.then_some(&on_chunk),
            4 * 1024 * 1024,
        )
        .await?;
        network_plugin(&app, &plugin_id, session, domain)?;
        let body = String::from_utf8(bytes).map_err(|_| "Expected UTF-8 text.")?;
        Ok(serde_json::json!({"status":status,"body":body}).to_string())
    };
    let result = tokio::select! {
        biased;
        _ = rx => Err("Request cancelled.".into()),
        result = run => result,
    };
    REQUESTS.lock().unwrap().remove(&key);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn https_requires_explicit_domain() {
        let domains = vec!["api.example.org".to_owned()];
        assert!(endpoint("https://api.example.org/v1", &domains).is_ok());
        for raw in [
            "http://api.example.org",
            "https://sub.api.example.org",
            "https://api.example.org:8443",
            "https://user@api.example.org",
            "https://api.example.org.evil.com",
        ] {
            assert!(endpoint(raw, &domains).is_err());
        }
        for name in [
            "localhost",
            "*.example.org",
            "127.0.0.1",
            "[::1]",
            "x.com/",
            "x..com",
        ] {
            assert!(!domain_valid(name));
        }
    }
}
