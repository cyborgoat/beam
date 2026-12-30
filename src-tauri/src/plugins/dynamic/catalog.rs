use super::*;
#[derive(Clone, Copy, Debug, Deserialize, Serialize, Type, PartialEq, Eq)]
pub enum CatalogAction {
    Install,
    Update,
}

fn version_action(local: Option<&str>, available: &str) -> Option<CatalogAction> {
    use semver::Version;
    let Some(local) = local else {
        return Some(CatalogAction::Install);
    };
    let old = Version::parse(local).ok()?;
    let new = Version::parse(available).ok()?;
    new.cmp_precedence(&old)
        .is_gt()
        .then_some(CatalogAction::Update)
}

pub(super) fn catalog_action<'a>(
    config: &Config,
    id: &str,
    mut previous: impl Iterator<Item = &'a str>,
    available: &str,
) -> Option<CatalogAction> {
    let local = config
        .plugin(id)
        .or_else(|| previous.find_map(|old| config.plugin(old)));
    version_action(local.map(|p| p.manifest.version.as_str()), available)
}

#[test]
fn catalog_only_updates_to_strictly_newer_versions() {
    assert_eq!(version_action(None, "1.0.0"), Some(CatalogAction::Install));
    for version in ["1.0.0", "0.9.9", "1.0.0+other", "1.0.0-beta", "dev"] {
        assert_eq!(version_action(Some("1.0.0"), version), None);
    }
    assert_eq!(version_action(Some("dev"), "2.0.0"), None);
    assert_eq!(
        version_action(Some("1.0.0-beta"), "1.0.0"),
        Some(CatalogAction::Update)
    );
    assert_eq!(
        version_action(Some("1.9.0"), "1.10.0"),
        Some(CatalogAction::Update)
    );
}

pub const PLUGIN_CATALOG_URL: &str = "https://beam.x21labs.com/plugins/catalog.json";
#[derive(Clone, Debug, Deserialize, Serialize, Type)]
pub struct CatalogCommand {
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub shortcuts: Vec<String>,
    pub name: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub alias: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
pub struct PluginPreview {
    pub label: String,
    pub url: String,
    pub alt: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(tag = "kind", content = "text", rename_all = "lowercase")]
pub enum ExamplePreview {
    Value(String),
    Task(String),
    Excerpt(String),
}

impl ExamplePreview {
    pub fn valid(&self) -> bool {
        let text = match self {
            Self::Value(text) | Self::Task(text) | Self::Excerpt(text) => text,
        };
        !text.trim().is_empty() && text.chars().count() <= 160
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
pub struct UsageExample {
    pub preview: Option<ExamplePreview>,
    pub input: String,
    pub description: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPlugin {
    #[serde(default)]
    pub previous_id: Option<String>,
    #[serde(default)]
    pub legacy_ids: Vec<String>,
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub icon: String,
    #[serde(default)]
    pub icon_webp: String,
    pub permissions: Vec<String>,
    #[serde(default)]
    pub tools: bool,
    #[serde(skip_deserializing)]
    pub action: Option<CatalogAction>,
    pub download_url: String,
    #[serde(default, skip_serializing)]
    pub(super) sha256: Option<String>,
    #[serde(default)]
    pub detail_path: String,
    #[serde(default)]
    pub about: String,
    #[serde(default)]
    pub commands: Vec<CatalogCommand>,
    #[serde(default)]
    pub previews: Vec<PluginPreview>,
    #[serde(default)]
    pub examples: Vec<UsageExample>,
}

impl CatalogPlugin {
    pub(super) fn previous_ids(&self) -> impl Iterator<Item = &str> {
        self.previous_id
            .iter()
            .chain(&self.legacy_ids)
            .map(String::as_str)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginCatalog {
    pub updated_at: String,
    pub plugins: Vec<CatalogPlugin>,
}

#[cfg(debug_assertions)]
pub(super) const DEV_CATALOG: &str = "http://localhost:3000/plugins/catalog.json";

pub(super) fn registry_url(value: &str) -> Result<tauri::Url, String> {
    let value = match value.trim() {
        "" => PLUGIN_CATALOG_URL,
        value => value,
    };
    let url = tauri::Url::parse(value).map_err(|_| "Enter the HTTPS URL of a plugin catalog.")?;
    #[cfg(debug_assertions)]
    if url.as_str() == DEV_CATALOG {
        return Ok(url);
    }
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return Err("Use an HTTPS catalog URL without credentials.".into());
    }
    Ok(url)
}

#[tauri::command]
#[specta::specta]
pub fn plugin_registry(app: AppHandle) -> Result<String, String> {
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    db.0.query_row(
        "SELECT COALESCE((SELECT url FROM plugin_registry WHERE id=1), '')",
        [],
        |row| row.get(0),
    )
    .map_err(crate::error_message)
}

#[tauri::command]
#[specta::specta]
pub fn set_plugin_registry(app: AppHandle, url: String) -> Result<(), String> {
    registry_url(&url)?;
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    db.0.execute(
        "INSERT OR REPLACE INTO plugin_registry VALUES (1, ?1)",
        [url.trim()],
    )
    .map_err(crate::error_message)?;
    Ok(())
}

pub(super) fn registry_asset(registry: &tauri::Url, value: &str) -> Result<String, String> {
    let url = registry
        .join(value)
        .map_err(|_| "Invalid plugin asset URL.")?;
    if url.origin() != registry.origin()
        || url.scheme() != registry.scheme()
        || !url.username().is_empty()
        || url.password().is_some()
        || value.trim().is_empty()
    {
        return Err("Plugin assets must come from the configured registry origin.".into());
    }
    Ok(url.to_string())
}

fn registry_client(registry: &tauri::Url) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder();
    if registry.host_str() == Some("localhost") {
        builder = builder.no_proxy();
    }
    builder
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(crate::error_message)
}

#[derive(Clone, Serialize, Type)]
#[serde(tag = "stage", rename_all = "snake_case")]
pub enum InstallProgress {
    Connecting,
    Downloading { received: u32, total: Option<u32> },
    Verifying,
    Installing,
}

fn transfer_error(subject: &str, error: reqwest::Error) -> String {
    let hint = if error.is_timeout() {
        "The request timed out. Check your connection and retry."
    } else if error.is_connect() {
        "Check your connection and the registry URL, then retry."
    } else {
        "The transfer was interrupted. Try again."
    };
    format!("Could not load {subject}. {hint}")
}

pub(super) fn verify_download(
    bytes: &[u8],
    expected: Option<&str>,
    required: bool,
) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    match expected {
        None if !required => Ok(()),
        Some(hash) if hash.eq_ignore_ascii_case(&format!("{:x}", Sha256::digest(bytes))) => Ok(()),
        _ => Err("The download failed the catalog integrity check. Refresh the registry and retry. If it persists, contact the publisher.".into()),
    }
}

#[test]
fn catalog_download_must_match_its_declared_digest() {
    let hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    assert!(verify_download(b"abc", Some(hash), true).is_ok());
    assert!(verify_download(b"bad", Some(hash), false).is_err());
    assert!(verify_download(b"abc", None, true).is_err());
    assert!(verify_download(b"abc", None, false).is_ok());
}

pub(super) async fn download_bytes(
    registry: &tauri::Url,
    url: &str,
    progress: impl Fn(InstallProgress),
) -> Result<Vec<u8>, String> {
    let mut response = registry_client(registry)?
        .get(url)
        .send()
        .await
        .map_err(|err| transfer_error("the plugin", err))?;
    if !response.status().is_success() {
        return Err(format!(
            "Could not download the plugin (HTTP {}). Refresh the registry and try again.",
            response.status()
        ));
    }
    let total = response.content_length().filter(|size| *size > 0);
    if total.is_some_and(|size| size > MAX_PACKAGE_BYTES) {
        return Err("The plugin exceeds the 32 MiB download limit. Contact the publisher.".into());
    }
    let mut bytes = Vec::with_capacity(total.unwrap_or_default() as usize);
    let report = |received| {
        progress(InstallProgress::Downloading {
            received,
            total: total.map(|size| size as u32),
        })
    };
    report(0);
    let mut last = Instant::now();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| transfer_error("the plugin", err))?
    {
        if (bytes.len() + chunk.len()) as u64 > MAX_PACKAGE_BYTES {
            return Err(
                "The plugin exceeds the 32 MiB download limit. Contact the publisher.".into(),
            );
        }
        bytes.extend_from_slice(&chunk);
        if last.elapsed() >= Duration::from_millis(80) {
            report(bytes.len() as u32);
            last = Instant::now();
        }
    }
    report(bytes.len() as u32);
    Ok(bytes)
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_catalog(app: AppHandle) -> Result<PluginCatalog, String> {
    let registry = registry_url(&plugin_registry(app.clone())?)?;
    let mut catalog = load_catalog(&registry).await?;
    let host = app.state::<Registry>();
    let config = host.config.read().unwrap();
    catalog.plugins.retain(|entry| entry.id != AI_ID);
    for entry in &mut catalog.plugins {
        if !entry.icon_webp.is_empty() && !valid_catalog_icon(&entry.icon_webp) {
            entry.icon_webp.clear();
        }
        entry.action = catalog_action(&config, &entry.id, entry.previous_ids(), &entry.version);
    }
    Ok(catalog)
}

// Optional artwork is display-only. A bad icon must not block installs or updates.
fn valid_catalog_icon(encoded: &str) -> bool {
    use base64::{engine::general_purpose::STANDARD, Engine};
    if encoded.len() > 32 * 1024 {
        return false;
    }
    let Ok(bytes) = STANDARD.decode(encoded) else {
        return false;
    };
    valid_plugin_icon(&bytes)
}

pub(super) fn valid_plugin_icon(bytes: &[u8]) -> bool {
    use image::{codecs::webp::WebPDecoder, ImageDecoder};
    use std::io::Cursor;
    if bytes.len() > 24 * 1024 {
        return false;
    }
    let Ok(image) = WebPDecoder::new(Cursor::new(bytes)) else {
        return false;
    };
    !image.has_animation()
        && image.dimensions() == (128, 128)
        && image::DynamicImage::from_decoder(image).is_ok()
}

#[test]
fn catalog_artwork_requires_a_static_128px_webp() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::io::Cursor;

    let icon = |size| {
        let mut bytes = Cursor::new(Vec::new());
        image::RgbImage::new(size, size)
            .write_to(&mut bytes, image::ImageFormat::WebP)
            .unwrap();
        STANDARD.encode(bytes.into_inner())
    };
    assert!(valid_catalog_icon(&icon(128)));
    assert!(!valid_catalog_icon(&icon(256)));
    assert!(!valid_catalog_icon("invalid"));
    assert!(!valid_catalog_icon(&"A".repeat(33 * 1024)));
}

pub(super) async fn load_catalog(registry: &tauri::Url) -> Result<PluginCatalog, String> {
    let response = registry_client(registry)?
        .get(registry.as_str())
        .send()
        .await
        .map_err(|err| transfer_error("the plugin catalog", err))?;
    if !response.status().is_success() {
        return Err(format!(
            "Could not load the plugin catalog (HTTP {}). Check the registry URL and try again.",
            response.status()
        ));
    }
    let mut catalog = response
        .json::<PluginCatalog>()
        .await
        .map_err(|err| format!("Plugin catalog is invalid: {err}"))?;
    let mut ids = HashSet::new();
    for entry in &mut catalog.plugins {
        if !valid_slug(&entry.id)
            || RESERVED_IDS.contains(&entry.id.as_str())
            || (!entry.legacy_ids.is_empty() && entry.previous_id.is_none())
            || !ids.insert(entry.id.clone())
        {
            return Err("Invalid or duplicate catalog plugin ID.".into());
        }
        entry.download_url = registry_asset(registry, &entry.download_url)?;
        for preview in &mut entry.previews {
            preview.url = registry_asset(registry, &preview.url)?;
        }
    }
    let mut previous = HashSet::new();
    for old in catalog.plugins.iter().flat_map(CatalogPlugin::previous_ids) {
        if !valid_slug(old)
            || old == AI_ID
            || RESERVED_IDS.contains(&old)
            || ids.contains(old)
            || !previous.insert(old)
        {
            return Err("Invalid or conflicting previous plugin ID.".into());
        }
    }
    Ok(catalog)
}
