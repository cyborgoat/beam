use super::*;
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};

#[derive(Clone, Serialize, Deserialize, Type)]
pub struct Quicklink {
    pub id: u32,
    pub name: String,
    pub url: String,
    pub version: u32,
    pub options: CommandOptions,
    pub icon: String,
    pub prompt: String,
}
pub(super) struct LinkSearch {
    title: crate::core::title::Title,
    domain: Option<String>,
}

impl LinkSearch {
    pub(super) fn new(link: &Quicklink) -> Self {
        Self {
            title: crate::core::title::Title::new(&link.name),
            domain: tauri::Url::parse(&link.url).ok()
                .and_then(|url| url.host_str().map(str::to_lowercase)),
        }
    }
}

const FIELD: &str = "{query}";
fn validate(url: &str) -> Result<(), String> {
    let parsed = tauri::Url::parse(url).map_err(|_| "Enter a full HTTP or HTTPS URL.")?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none()
        || url.contains(char::is_whitespace)
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("Use an HTTP or HTTPS URL without spaces or credentials.".into());
    }
    let remainder = url.replacen(FIELD, "", 1);
    let query = url
        .split('#')
        .next()
        .and_then(|part| part.split_once('?'))
        .map(|(_, q)| q)
        .unwrap_or("");
    if remainder.contains(['{', '}'])
        || (url.contains(FIELD)
            && !query.split('&').any(|pair| {
                pair.split_once('=')
                    .is_some_and(|(key, value)| !key.is_empty() && value == FIELD)
            }))
    {
        return Err("Use {query} once as a parameter value, for example ?q={query}.".into());
    }
    Ok(())
}
impl Quicklink {
    pub(super) fn wikipedia() -> Self {
        Self {
            id: 0,
            version: 0,
            name: "Search Wikipedia".into(),
            url: "https://en.wikipedia.org/w/index.php?search={query}".into(),
            icon: "book".into(),
            prompt: String::new(),
            options: CommandOptions {
                alias: "wiki".into(),
                enabled: true,
            },
        }
    }

    pub fn save(&self, db: &rusqlite::Connection) -> Result<(), String> {
        let name = self.name.trim();
        let url = self.url.trim();
        if name.is_empty() || name.chars().count() > 100 {
            return Err("Enter a name up to 100 characters.".into());
        }
        validate(url)?;
        if self.prompt.chars().count() > 80 {
            return Err("Use up to 80 characters for the prompt.".into());
        }
        let icon = save_icon(db, &self.icon)?;
        let changed = if self.id == 0 {
            db.execute(
                "INSERT INTO quicklinks(name,url) VALUES(?1,?2)",
                [name, url],
            )
        } else {
            db.execute(
                "UPDATE quicklinks SET name=?1,url=?2,version=version+1 WHERE id=?3 AND version=?4",
                rusqlite::params![name, url, self.id, self.version],
            )
        }
        .map_err(crate::error_message)?;
        if changed == 0 {
            return Err("Quicklink has changed".into());
        }
        let id = if self.id == 0 {
            db.last_insert_rowid() as u32
        } else {
            self.id
        };
        self.options.save(db, &format!("beam.quicklinks/{id}"))?;
        db.execute(
            "INSERT OR REPLACE INTO quicklink_details(id,icon,prompt) VALUES(?1,?2,?3)",
            rusqlite::params![id, icon, self.prompt.trim()],
        )
        .map_err(crate::error_message)?;
        Ok(())
    }
    fn target(&self, argument: Option<&str>) -> Result<Effect, String> {
        validate(&self.url)?;
        if !self.url.contains(FIELD) {
            return Ok(Effect::Url(self.url.clone()));
        }
        let Some(text) = argument else {
            return Ok(Effect::Prompt(if self.prompt.is_empty() {
                "Search term".into()
            } else {
                self.prompt.clone()
            }));
        };
        if text.trim().is_empty() {
            return Err("Enter a search term.".into());
        }
        preview_quicklink(self.url.clone(), text.to_owned()).map(Effect::Url)
    }
}
pub struct Quicklinks;
impl Plugin for Quicklinks {
    fn id(&self) -> &str {
        "quicklinks"
    }
    fn name(&self) -> &str {
        "Quicklinks"
    }
    fn icon(&self) -> &str {
        "link"
    }
    fn description(&self) -> &str {
        "Open websites and search them by name or alias."
    }
    fn fields(&self) -> Vec<Field> {
        vec![
            Field::toggle("Search", "names", "Match link names", true),
            Field::toggle("Search", "domains", "Match destination domains", false),
            Field::toggle("Search", "fuzzy", "Fuzzy matching", true),
            Field::toggle("Appearance", "url", "Show destination URL", true),
            Field::toggle("Appearance", "icons", "Show link icons", true),
            Field::toggle("Behavior", "prompt", "Prompt for missing arguments", true),
            Field::toggle(
                "Behavior",
                "inline",
                "Allow inline arguments through aliases",
                true,
            ),
        ]
    }
    fn search(&self, query: &str, scope: SearchScope, config: &Config, rows: &mut Vec<CommandRow>) {
        if scope != SearchScope::All {
            return;
        }
        let enabled = |key: &str| config.options.get(self.id(), key) == "true";
        let term = query.to_lowercase();
        let fuzzy = enabled("fuzzy");
        let names = enabled("names");
        let domains = enabled("domains");
        let matches = |text: &str| {
            if fuzzy { matches_lowercase_terms(&term, text) } else { text.contains(&term) }
        };
        for (link, search) in config.links.iter().zip(&config.link_search) {
            if !link.options.enabled {
                continue;
            }
            let alias = link.options.named_argument(query, &link.name);
            let template = link.url.contains(FIELD);
            let inline = template && enabled("inline") && alias.is_some_and(|arg| !arg.is_empty());
            if alias.is_some_and(|arg| !arg.is_empty()) && !inline {
                continue;
            }
            let tier = if names {
                search.title.classify(&term)
                    .filter(|tier| fuzzy || !matches!(tier, MatchTier::Typo | MatchTier::Abbreviation))
            } else {
                None
            };
            if alias.is_none() && tier.is_none()
                && !(names && matches(&search.title.lower))
                && !(domains && search.domain.as_deref().is_some_and(matches))
            {
                continue;
            }
            let needs_input = template && !inline;
            if needs_input && !enabled("prompt") {
                continue;
            }
            let mut row = self.row(
                &link.id.to_string(),
                &link.name,
                if enabled("url") { &link.url } else { "" },
                if needs_input { "Enter Query" } else { "Open" },
            );
            row.icon = if enabled("icons") {
                link.icon.clone()
            } else {
                String::new()
            };
            row.exact = alias.is_some();
            row.version = link.version;
            row.match_tier = tier.unwrap_or(MatchTier::Path);
            rows.push(row);
        }
    }
    fn run(&self, config: &Config, request: &Invocation) -> Result<Effect, String> {
        let link = config
            .links
            .iter()
            .find(|link| format!("beam.quicklinks/{}", link.id) == request.id)
            .ok_or("Quicklink unavailable")?;
        let inline = link
            .options
            .named_argument(&request.query, &link.name)
            .filter(|s| !s.is_empty() && config.options.get("quicklinks", "inline") == "true");
        link.target(inline.or(request.argument.as_deref()))
    }
}

#[test]
fn substitutions_are_confined_to_one_value() {
    for url in [
        "file:///tmp/test",
        "https://{query}.test",
        "https://a.test/{query}",
        "https://a.test?q={query}&b={query}",
    ] {
        assert!(validate(url).is_err())
    }
    let link = Quicklink {
        options: CommandOptions::default(),
        icon: "link".into(),
        prompt: String::new(),
        id: 0,
        name: "Example".into(),
        url: "https://example.com?q={query}".into(),
        version: 0,
    };
    assert!(matches!(link.target(None), Ok(Effect::Prompt(_))));
    assert!(
        matches!(link.target(Some("a&b #")),Ok(Effect::Url(url)) if url=="https://example.com?q=a%26b%20%23")
    );
}

#[tauri::command]
#[specta::specta]
pub fn preview_quicklink(url: String, query: String) -> Result<String, String> {
    validate(&url)?;
    Ok(url.replace(
        FIELD,
        &utf8_percent_encode(query.trim(), NON_ALPHANUMERIC).to_string(),
    ))
}

fn save_icon(db: &rusqlite::Connection, icon: &str) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    if let Some(data) = icon.strip_prefix("upload:") {
        if data.len() > 699052 {
            return Err("Choose an image up to 512 KB.".into());
        }
        let bytes = STANDARD.decode(data).map_err(|_| "Invalid image")?;
        let png = normalize_icon(&bytes)?;
        return db.query_row("INSERT INTO quicklink_icons VALUES('custom:' || lower(hex(randomblob(16))),?1) RETURNING key",[png],|r|r.get(0)).map_err(crate::error_message);
    }
    let names: Vec<String> = serde_json::from_str(include_str!(
        "../../../../packages/plugin-sdk/src/icons.json"
    ))
    .unwrap();
    if names.iter().any(|name| name == icon)
        || (icon.starts_with("custom:")
            && db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM quicklink_icons WHERE key=?1)",
                    [icon],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(crate::error_message)?)
    {
        return Ok(icon.to_owned());
    }
    Err("Choose a valid icon.".into())
}

fn normalize_icon(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use image::{ImageFormat, ImageReader};
    use std::io::Cursor;
    if bytes.len() > 512 * 1024 {
        return Err("Choose an image up to 512 KB.".into());
    }
    let bad = "Choose a static PNG, JPEG or WebP image.";
    let format = image::guess_format(bytes).map_err(|_| bad)?;
    match format {
        ImageFormat::Png
            if !image::codecs::png::PngDecoder::new(Cursor::new(bytes))
                .map_err(|_| bad)?
                .is_apng()
                .map_err(|_| bad)? =>
        {
            ()
        }
        ImageFormat::WebP
            if !image::codecs::webp::WebPDecoder::new(Cursor::new(bytes))
                .map_err(|_| bad)?
                .has_animation() =>
        {
            ()
        }
        ImageFormat::Jpeg => (),
        _ => return Err(bad.into()),
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(2048);
    limits.max_image_height = Some(2048);
    reader.limits(limits);
    let img = reader
        .decode()
        .map_err(|_| "Choose a valid image up to 2048 × 2048 pixels.")?
        .thumbnail(128, 128)
        .to_rgba8();
    let mut canvas = image::RgbaImage::new(128, 128);
    image::imageops::overlay(
        &mut canvas,
        &img,
        ((128 - img.width()) / 2).into(),
        ((128 - img.height()) / 2).into(),
    );
    let mut out = Cursor::new(Vec::new());
    canvas
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|_| bad)?;
    Ok(out.into_inner())
}

#[test]
fn icon_limits_and_padding() {
    assert!(normalize_icon(&[0; 10]).is_err());
    assert!(normalize_icon(&vec![0; 524289]).is_err());
    let mut out = std::io::Cursor::new(Vec::new());
    image::RgbImage::new(200, 100)
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    let img = image::load_from_memory(&normalize_icon(out.get_ref()).unwrap())
        .unwrap()
        .to_rgba8();
    assert_eq!(img.dimensions(), (128, 128));
    assert_eq!(img.get_pixel(0, 0)[3], 0);
    assert_eq!(img.get_pixel(64, 64)[3], 255);
}
