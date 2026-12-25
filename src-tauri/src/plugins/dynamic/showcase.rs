use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::webp::WebPDecoder, ImageDecoder};
use std::io::{Cursor, Read};

#[derive(Deserialize, Default)]
#[serde(default)]
struct Showcase {
    about: String,
    examples: Vec<UsageExample>,
    previews: Vec<PreviewFile>,
}

#[derive(Deserialize)]
struct PreviewFile {
    file: String,
    label: String,
    alt: String,
}

#[derive(Serialize, Type)]
pub struct PluginShowcase {
    about: String,
    examples: Vec<UsageExample>,
    previews: Vec<PluginPreview>,
    commands: Vec<CatalogCommand>,
}

// Only fixed package locations are readable. Reject external links and oversized files.
fn asset(root: &Path, relative: &Path, limit: u64) -> Option<Vec<u8>> {
    let path = root.join(relative).canonicalize().ok()?;
    if !path.starts_with(root) || !path.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= limit).then_some(bytes)
}

fn preview(root: &Path, spec: PreviewFile) -> Option<PluginPreview> {
    let stem = spec.file.strip_suffix(".webp")?;
    if stem.is_empty()
        || !stem
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        || spec.label.trim().is_empty()
        || spec.alt.trim().is_empty()
    {
        return None;
    }
    let bytes = asset(root, &Path::new("previews").join(spec.file), 1024 * 1024)?;
    let decoder = WebPDecoder::new(Cursor::new(&bytes)).ok()?;
    let (w, h) = decoder.dimensions();
    if decoder.has_animation() || w > 3072 || h > 3072 {
        return None;
    }
    Some(PluginPreview {
        label: spec.label,
        alt: spec.alt,
        url: format!("data:image/webp;base64,{}", STANDARD.encode(bytes)),
    })
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_showcase(app: AppHandle, plugin_id: String) -> Option<PluginShowcase> {
    let registry = app.state::<Registry>();
    let (root, commands) = {
        let config = registry.config.read().unwrap();
        let plugin = config.plugins.iter().find(|p| p.manifest.id == plugin_id)?;
        if plugin.manifest.showcase.as_deref() != Some("showcase.json") {
            return None;
        }
        let group = plugin.manifest.alias_group.as_ref();
        let commands = plugin
            .manifest
            .commands
            .iter()
            .map(|cmd| CatalogCommand {
                id: cmd.id.clone(),
                keywords: cmd.keywords.clone(),
                shortcuts: group.map(|g| g.shortcuts(&cmd.id)).unwrap_or_default(),
                name: cmd.name.clone(),
                alias: cmd.alias.clone(),
                subtitle: cmd.subtitle.clone(),
            })
            .collect();
        (plugin.root_dir.clone(), commands)
    };
    let data = asset(&root, Path::new("showcase.json"), 64 * 1024)?;
    let showcase: Showcase = serde_json::from_slice(&data).ok()?;
    Some(PluginShowcase {
        about: showcase.about,
        examples: showcase.examples.into_iter().take(8).collect(),
        previews: showcase
            .previews
            .into_iter()
            .take(8)
            .filter_map(|file| preview(&root, file))
            .collect(),
        commands,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packaged_gallery_accepts_only_local_static_webp() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::create_dir(root.join("previews")).unwrap();
        let file = root.join("previews/frame.webp");
        image::RgbImage::new(16, 16).save(&file).unwrap();
        let read = |name: &str| {
            preview(
                &root,
                PreviewFile {
                    file: name.into(),
                    label: "Frame".into(),
                    alt: "Sample".into(),
                },
            )
        };
        assert!(read("frame.webp")
            .unwrap()
            .url
            .starts_with("data:image/webp;base64,"));
        assert!(read("../previews/frame.webp").is_none());
        assert!(asset(&root, Path::new("previews/frame.webp"), 1).is_none());
        fs::write(file, "invalid").unwrap();
        assert!(read("frame.webp").is_none());
    }
}
