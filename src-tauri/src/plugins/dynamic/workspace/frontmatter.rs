//! Keep the original YAML bytes. Only splice the tags entry, and verify the
//! resulting mapping before accepting the edit.
use serde_yaml_ng::{Mapping, Value};

const INVALID: &str = "Cannot safely edit this front matter. Fix the YAML in your default editor.";

pub struct Document<'a> {
    pub header: &'a str,
    pub body: &'a str,
    pub tags: Vec<String>,
    yaml: &'a str,
    mapping: Mapping,
}

fn normalize(values: &[String]) -> Result<Vec<String>, String> {
    let mut seen = std::collections::HashSet::new();
    let mut tags = Vec::new();
    for value in values {
        let tag = value.trim().trim_start_matches('#').trim();
        if tag.is_empty() {
            continue;
        }
        if tag.contains(',') || tag.chars().any(char::is_control) {
            return Err("Tags cannot contain commas or control characters.".into());
        }
        if seen.insert(tag.to_lowercase()) {
            tags.push(tag.to_owned());
        }
    }
    Ok(tags)
}

impl<'a> Document<'a> {
    pub fn parse(text: &'a str) -> Result<Self, String> {
        let text = text.trim_start_matches('\u{feff}');
        let mut lines = text.split_inclusive('\n');
        let first = lines.next().unwrap_or_default();
        let mut doc = Self {
            header: "",
            body: text,
            tags: vec![],
            yaml: "",
            mapping: Mapping::new(),
        };
        if first.trim_end() != "---" {
            return Ok(doc);
        }
        let mut end = first.len();
        for line in lines {
            if matches!(line.trim_end(), "---" | "...") {
                let yaml = &text[first.len()..end];
                let map = serde_yaml_ng::from_str::<Option<Mapping>>(yaml)
                    .map_err(|_| INVALID)?
                    .unwrap_or_default();
                let tags = match map.get("tags") {
                    None | Some(Value::Null) => vec![],
                    Some(Value::String(tag)) => vec![tag.clone()],
                    Some(Value::Sequence(values)) => values
                        .iter()
                        .map(|v| v.as_str().map(str::to_owned).ok_or(INVALID))
                        .collect::<Result<_, _>>()?,
                    _ => return Err(INVALID.into()),
                };
                (doc.header, doc.body) = text.split_at(end + line.len());
                doc.yaml = yaml;
                doc.mapping = map;
                doc.tags = normalize(&tags)?;
                return Ok(doc);
            }
            end += line.len();
        }
        // A leading horizontal rule without a closing delimiter is Markdown.
        Ok(doc)
    }

    pub fn render(&self, tags: &[String], body: &str) -> Result<String, String> {
        let tags = normalize(tags)?;
        let newline = if self.header.contains("\r\n") {
            "\r\n"
        } else {
            "\n"
        };
        let mut header = self.header.to_owned();
        if self.tags != tags {
            let mut yaml = self.yaml.to_owned();
            let mut expected = self.mapping.clone();
            if expected.remove("tags").is_some() {
                let mut start = 0;
                let mut lines = self.yaml.split_inclusive('\n');
                let line = lines
                    .find(|line| {
                        if line.split_once(':').is_some_and(|(key, _)| {
                            matches!(key.trim_end(), "tags" | "'tags'" | "\"tags\"")
                        }) {
                            true
                        } else {
                            start += line.len();
                            false
                        }
                    })
                    .ok_or(INVALID)?;
                let mut end = start + line.len();
                for line in lines {
                    if !(line.starts_with(char::is_whitespace) || line.starts_with("- ")) {
                        break;
                    }
                    if !line.trim().is_empty() && !line.trim_start().starts_with('#') {
                        end += line.len();
                    } else {
                        break;
                    }
                }
                yaml.replace_range(start..end, "");
            }
            if !tags.is_empty() {
                // A quoted JSON array is also a valid YAML flow sequence.
                yaml.push_str(&format!(
                    "tags: {}{newline}",
                    serde_json::to_string(&tags).map_err(|_| INVALID)?
                ));
                expected.insert(
                    "tags".into(),
                    Value::Sequence(tags.into_iter().map(Value::String).collect()),
                );
            }
            let actual = serde_yaml_ng::from_str::<Option<Mapping>>(&yaml)
                .map_err(|_| INVALID)?
                .unwrap_or_default();
            if actual != expected {
                return Err(INVALID.into());
            }
            header = if yaml.trim().is_empty() {
                String::new()
            } else {
                format!("---{newline}{yaml}---{newline}")
            };
        }
        if !header.is_empty() && !header.ends_with('\n') && !body.is_empty() {
            header.push_str(newline);
        }
        Ok(header + body)
    }
}
