use std::borrow::Cow;

use chrono::{DateTime, Local, NaiveDate};

use super::search::{FileCategory, IndexedItem, ItemKind};

#[derive(Default)]
pub struct Query<'a> {
    pub original: &'a str,
    pub text: Cow<'a, str>,
    extensions: Vec<String>,
    kinds: Vec<String>,
    parents: Vec<String>,
    dates: Vec<NaiveDate>,
}

impl<'a> From<&'a str> for Query<'a> {
    fn from(input: &'a str) -> Self {
        let original = input.trim();
        let mut query = Self {
            original,
            text: Cow::Borrowed(original),
            ..Self::default()
        };
        if !original.contains(':') {
            return query;
        }
        let mut terms = Vec::new();
        for token in original.split_whitespace() {
            let lower = token.to_lowercase();
            let Some((key, value)) = lower.split_once(':').filter(|(_, v)| !v.is_empty()) else {
                terms.push(token);
                continue;
            };
            match key {
                "ext" => query.extensions.push(value.trim_start_matches('.').into()),
                "type"
                    if matches!(
                        value,
                        "file"
                            | "folder"
                            | "app"
                            | "document"
                            | "text"
                            | "image"
                            | "video"
                            | "audio"
                            | "archive"
                    ) =>
                {
                    query.kinds.push(value.into())
                }
                "in" => {
                    let parent = value.replace('\\', "/");
                    query
                        .parents
                        .push(format!("/{}/", parent.trim_matches('/')));
                }
                "modified" => {
                    let date = match value {
                        "today" => Some(Local::now().date_naive()),
                        "yesterday" => Local::now().date_naive().pred_opt(),
                        _ => NaiveDate::parse_from_str(value, "%Y-%m-%d").ok(),
                    };
                    if let Some(date) = date {
                        query.dates.push(date)
                    } else {
                        terms.push(token)
                    }
                }
                _ => terms.push(token),
            }
        }
        if query.filtered() {
            query.text = Cow::Owned(terms.join(" "));
        }
        query
    }
}

impl Query<'_> {
    pub fn filtered(&self) -> bool {
        !self.extensions.is_empty()
            || !self.kinds.is_empty()
            || !self.parents.is_empty()
            || !self.dates.is_empty()
    }

    pub fn matches(&self, item: &IndexedItem) -> bool {
        if !self.extensions.is_empty()
            && !item
                .extension
                .as_ref()
                .is_some_and(|ext| self.extensions.contains(ext))
        {
            return false;
        }
        if !self.kinds.is_empty()
            && !self.kinds.iter().any(|kind| match kind.as_str() {
                "file" => item.record.kind == ItemKind::File,
                "app" => item.category == FileCategory::App,
                "folder" => item.category == FileCategory::Folder,
                "document" => item.category == FileCategory::Document,
                "text" => item.category == FileCategory::Text,
                "image" => item.category == FileCategory::Image,
                "audio" => item.category == FileCategory::Audio,
                "video" => item.category == FileCategory::Video,
                "archive" => item.category == FileCategory::Archive,
                _ => false,
            })
        {
            return false;
        }
        if !self.parents.is_empty() {
            let parent = item
                .record
                .path
                .rsplit_once(['/', '\\'])
                .map_or("", |(p, _)| p);
            let path = format!("/{}/", parent.to_lowercase().replace('\\', "/"));
            if !self.parents.iter().all(|p| path.contains(p)) {
                return false;
            }
        }
        self.dates.is_empty()
            || item
                .modified
                .get_or_init(|| {
                    std::fs::symlink_metadata(&item.record.path)
                        .ok()?
                        .modified()
                        .ok()
                })
                .is_some_and(|time| {
                    self.dates
                        .contains(&DateTime::<Local>::from(time).date_naive())
                })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::search::{prepare, ItemRecord};
    #[test]
    fn operators_combine_without_changing_literal_searches() {
        let root = tempfile::Builder::new().prefix("Files").tempdir().unwrap();
        let path = root.path().join("a.PDF");
        std::fs::write(&path, b"").unwrap();
        let items = prepare(vec![ItemRecord {
            name: "a.PDF".into(),
            path: path.to_string_lossy().into(),
            kind: ItemKind::File,
        }]);
        let input = format!(
            "a ext:pdf type:file in:{} modified:today",
            root.path().file_name().unwrap().to_string_lossy()
        );
        let query = Query::from(input.as_str());
        assert_eq!(query.text, "a");
        assert!(query.matches(&items[0]));
        for term in ["ext:txt", "type:folder", "in:Files", "modified:yesterday"] {
            assert!(!Query::from(term).matches(&items[0]));
        }
        assert_eq!(
            Query::from("https://example.com  type:foo").text,
            "https://example.com  type:foo"
        );
    }
}
