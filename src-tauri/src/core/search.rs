use std::{
    cmp::{Ordering as SortOrder, Reverse},
    path::Path,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc,
    },
};

use super::ranking::{now_ms, Ranking};
use nucleo_matcher::{
    pattern::{AtomKind, CaseMatching, Normalization, Pattern},
    Config, Matcher, Utf32String,
};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use specta::Type;

const RESULT_LIMIT: usize = 50;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    App,
    File,
    Folder,
}

impl ItemKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::App => "app",
            Self::File => "file",
            Self::Folder => "folder",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum SearchScope {
    All,
    Apps,
    Files,
    Images,
    Audio,
    Videos,
}

#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct ItemRecord {
    pub name: String,
    pub path: String,
    pub kind: ItemKind,
}

#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct SearchItem {
    pub name: String,
    pub path: String,
    pub category: FileCategory,
    pub match_tier: MatchTier,
}

#[derive(Serialize, Type)]
pub struct SearchResponse {
    pub query_id: u32,
    pub items: Vec<SearchItem>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum FileCategory {
    App,
    Folder,
    Document,
    Text,
    Image,
    Audio,
    Video,
    Archive,
    Other,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
pub struct SearchFilters {
    pub applications: bool,
    pub folders: bool,
    pub documents: bool,
    pub text: bool,
    pub images: bool,
    pub audio: bool,
    pub videos: bool,
    pub archives: bool,
    pub search_all_files: bool,
    pub custom_extensions: Vec<String>,
}

impl Default for SearchFilters {
    fn default() -> Self {
        Self {
            applications: true,
            folders: true,
            documents: true,
            text: true,
            images: true,
            audio: false,
            videos: false,
            archives: false,
            search_all_files: false,
            custom_extensions: Vec::new(),
        }
    }
}

impl SearchFilters {
    pub fn available_scopes(&self) -> Vec<SearchScope> {
        let media_scopes = [
            (SearchScope::Images, FileCategory::Image, self.images),
            (SearchScope::Audio, FileCategory::Audio, self.audio),
            (SearchScope::Videos, FileCategory::Video, self.videos),
        ];
        let mut scopes = vec![SearchScope::All];
        if self.applications {
            scopes.push(SearchScope::Apps);
        }
        if self.folders
            || self.documents
            || self.text
            || self.images
            || self.audio
            || self.videos
            || self.archives
            || self.search_all_files
            || !self.custom_extensions.is_empty()
        {
            scopes.push(SearchScope::Files);
        }
        for (scope, category, enabled) in media_scopes {
            if enabled
                || self.search_all_files
                || self
                    .custom_extensions
                    .iter()
                    .any(|extension| classify_file(ItemKind::File, Some(extension)) == category)
            {
                scopes.push(scope);
            }
        }
        scopes
    }

    pub fn normalized(mut self) -> Self {
        let mut seen = Vec::with_capacity(self.custom_extensions.len());
        for raw in self.custom_extensions.drain(..) {
            for part in raw.split(|ch: char| ch == ',' || ch.is_whitespace() || ch == ';') {
                let cleaned = part.trim().trim_start_matches('.').to_ascii_lowercase();
                if cleaned.is_empty()
                    || cleaned.len() > 32
                    || !cleaned
                        .chars()
                        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' || ch == '+')
                {
                    continue;
                }
                if !seen.contains(&cleaned) {
                    seen.push(cleaned);
                }
            }
        }
        self.custom_extensions = seen;
        self
    }

    pub fn matches(&self, item: &IndexedItem) -> bool {
        match item.category {
            FileCategory::App => self.applications,
            FileCategory::Folder => self.folders,
            _ if self.search_all_files => true,
            category => {
                let preset = match category {
                    FileCategory::Document => self.documents,
                    FileCategory::Text => self.text,
                    FileCategory::Image => self.images,
                    FileCategory::Audio => self.audio,
                    FileCategory::Video => self.videos,
                    FileCategory::Archive => self.archives,
                    FileCategory::Other => false,
                    FileCategory::App | FileCategory::Folder => unreachable!(),
                };
                preset
                    || item
                        .extension
                        .as_deref()
                        .is_some_and(|ext| self.custom_extensions.iter().any(|custom| custom == ext))
            }
        }
    }
}

fn classify_file(kind: ItemKind, extension: Option<&str>) -> FileCategory {
    match kind {
        ItemKind::App => return FileCategory::App,
        ItemKind::Folder => return FileCategory::Folder,
        ItemKind::File => {}
    }
    match extension {
        Some(
            "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "pages" | "numbers"
            | "key" | "odt" | "ods" | "odp" | "rtf" | "epub" | "csv",
        ) => FileCategory::Document,
        Some(
            "txt" | "md" | "markdown" | "json" | "yaml" | "yml" | "toml" | "xml" | "html" | "htm"
            | "css" | "scss" | "js" | "mjs" | "cjs" | "ts" | "tsx" | "jsx" | "py" | "rs" | "go"
            | "java" | "kt" | "c" | "cc" | "cpp" | "h" | "hpp" | "cs" | "swift" | "rb" | "php"
            | "sh" | "zsh" | "bash" | "ps1" | "bat" | "cmd" | "sql" | "log" | "ini" | "cfg"
            | "conf",
        ) => FileCategory::Text,
        Some(
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "heic" | "heif" | "bmp" | "tif"
            | "tiff" | "ico" | "icns" | "avif" | "psd" | "fig" | "raw" | "cr2" | "nef" | "dng",
        ) => FileCategory::Image,
        Some(
            "mp3" | "wav" | "flac" | "aac" | "m4a" | "ogg" | "opus" | "wma" | "aiff" | "aif"
            | "caf" | "amr",
        ) => FileCategory::Audio,
        Some(
            "mp4" | "mov" | "mkv" | "avi" | "webm" | "wmv" | "m4v" | "mpeg" | "mpg" | "3gp"
            | "flv",
        ) => FileCategory::Video,
        Some(
            "zip" | "tar" | "gz" | "tgz" | "7z" | "rar" | "bz2" | "xz" | "dmg" | "pkg" | "iso"
            | "msi",
        ) => FileCategory::Archive,
        _ => FileCategory::Other,
    }
}

pub struct IndexedItem {
    pub record: ItemRecord,
    pub category: FileCategory,
    pub extension: Option<String>,
    pub modified: std::sync::OnceLock<Option<std::time::SystemTime>>,
    sort_name: String,
    name: Utf32String,
    path: Utf32String,
}

pub fn prepare(records: Vec<ItemRecord>) -> Vec<Arc<IndexedItem>> {
    let mut items: Vec<_> = records
        .into_iter()
        .map(|record| {
            let extension = if record.kind == ItemKind::File {
                Path::new(&record.path)
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .map(|ext| ext.to_ascii_lowercase())
            } else {
                None
            };
            let category = classify_file(record.kind, extension.as_deref());
            Arc::new(IndexedItem {
                modified: Default::default(),
                sort_name: record.name.to_lowercase(),
                name: Utf32String::from(record.name.as_str()),
                path: Utf32String::from(record.path.as_str()),
                category,
                extension,
                record,
            })
        })
        .collect();
    sort_items(&mut items);
    items
}

pub fn sort_items(items: &mut [Arc<IndexedItem>]) {
    items.sort_by(|left, right| left.compare(right));
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MatchTier {
    Path,
    Fuzzy,
    Typo,
    Substring,
    Prefix,
    QualifiedExact,
    Exact,
}

// At the first differing character only one edit is left, so the rest must match.
fn one_edit_apart(query: &str, name: &str) -> bool {
    let mut query = query.chars();
    let mut name = name.chars();
    loop {
        let query_tail = query.as_str();
        let name_tail = name.as_str();
        match (query.next(), name.next()) {
            (Some(a), Some(b)) if a == b => continue,
            (Some(a), Some(b)) => {
                return query.as_str() == name.as_str()
                    || query.as_str() == name_tail
                    || query_tail == name.as_str()
                    || (query.next() == Some(b)
                        && name.next() == Some(a)
                        && query.as_str() == name.as_str());
            }
            (None, None) => return false,
            _ => return query.as_str().is_empty() && name.as_str().is_empty(),
        }
    }
}

impl IndexedItem {
    fn file_stem(&self) -> Option<&str> {
        self.extension.as_ref()?;
        self.sort_name.rsplit_once('.').map(|(stem, _)| stem)
    }

    // Require literal evidence in both the basename and its parent path.
    // Only allocate a lowercase parent for plausible multi-word candidates.
    fn folder_match(&self, words: &[&str]) -> Option<(MatchTier, u8, u32)> {
        if words.len() < 2 || !words.iter().any(|word| self.sort_name.contains(word)) {
            return None;
        }
        let mut folders = words.iter().filter(|word| !self.sort_name.contains(**word));
        let first = folders.next()?;
        let (parent, _) = self.record.path.rsplit_once(['/', '\\'])?;
        let parent = parent.to_lowercase();
        let mut strength = 2;
        for word in std::iter::once(first).chain(folders) {
            if !parent.contains(word) {
                return None;
            }
            if !parent.split(['/', '\\']).any(|part| part == *word) {
                strength = 1;
            }
        }
        let tier = if words.contains(&self.sort_name.as_str())
            || self.file_stem().is_some_and(|stem| words.contains(&stem))
        {
            MatchTier::QualifiedExact
        } else if words.iter().any(|word| self.sort_name.starts_with(word)) {
            MatchTier::Prefix
        } else {
            MatchTier::Substring
        };
        Some((tier, strength, 0))
    }

    fn compare(&self, other: &Self) -> SortOrder {
        self.sort_name
            .cmp(&other.sort_name)
            .then_with(|| self.record.path.cmp(&other.record.path))
    }
}

pub fn in_scope(item: &ItemRecord, roots: &[String]) -> bool {
    item.kind == ItemKind::App
        || roots
            .iter()
            .any(|root| Path::new(&item.path).starts_with(root))
}

pub fn search<'a>(
    entries: &[Arc<IndexedItem>],
    roots: &[String],
    ranking: &Ranking,
    filters: &SearchFilters,
    query: impl Into<super::filters::Query<'a>>,
    scope: SearchScope,
    query_id: u32,
    latest: &AtomicU32,
) -> SearchResponse {
    let parsed = query.into();
    let signals = ranking.for_query(parsed.original, now_ms());
    let query = parsed.text.as_ref();
    let normalized_query = query.to_lowercase();
    let path_query = normalized_query
        .rsplit_once(['/', '\\'])
        .map(|(_, leaf)| (leaf, normalized_query.replace('\\', "/")));
    let allow_app_typo = normalized_query.chars().nth(3).is_some();
    let words: Vec<_> = normalized_query.split_whitespace().collect();
    let pattern = Pattern::new(
        query,
        CaseMatching::Ignore,
        Normalization::Smart,
        AtomKind::Fuzzy,
    );
    let mut ranked: Vec<_> = entries
        .par_chunks(1024)
        .enumerate()
        .map_init(
            || Matcher::new(Config::DEFAULT),
            |matcher, (chunk_index, chunk)| {
                let mut matches: Vec<_> = chunk
                    .iter()
                    .enumerate()
                    .take_while(|_| latest.load(Ordering::Relaxed) == query_id)
                    .filter_map(|(offset, item)| {
                        let kind = item.record.kind;
                        let included = match scope {
                            SearchScope::All => true,
                            SearchScope::Apps => kind == ItemKind::App,
                            SearchScope::Files => kind != ItemKind::App,
                            SearchScope::Images => item.category == FileCategory::Image,
                            SearchScope::Audio => item.category == FileCategory::Audio,
                            SearchScope::Videos => item.category == FileCategory::Video,
                        };
                        if !included || !filters.matches(item) || !in_scope(&item.record, roots) {
                            return None;
                        }
                        let name = &item.sort_name;
                        let (relevance, folder, text) = if query.is_empty() {
                            (MatchTier::Path, 0, 0)
                        } else if name == &normalized_query
                            || path_query.as_ref().is_some_and(|(leaf, path)| {
                                name == leaf
                                    && item.record.path.to_lowercase().replace('\\', "/") == *path
                            })
                        {
                            (MatchTier::Exact, 0, 0)
                        } else if name.starts_with(&normalized_query) {
                            let score = pattern.score(item.name.slice(..), matcher).unwrap_or(0);
                            (MatchTier::Prefix, 0, score)
                        } else if let Some(hint) = item.folder_match(&words) {
                            hint
                        } else {
                            match pattern.score(item.name.slice(..), matcher) {
                                Some(score) if name.contains(&normalized_query) => {
                                    (MatchTier::Substring, 0, score)
                                }
                                _ if kind == ItemKind::App
                                    && allow_app_typo
                                    && one_edit_apart(&normalized_query, name) =>
                                {
                                    (MatchTier::Typo, 0, 0)
                                }
                                Some(score) => (MatchTier::Fuzzy, 0, score),
                                None => (
                                    MatchTier::Path,
                                    0,
                                    pattern.score(item.path.slice(..), matcher)?,
                                ),
                            }
                        };
                        if !parsed.matches(item) {
                            return None;
                        }
                        let (score, recent) =
                            signals.score(&item.record.path, text, query.is_empty());
                        let index = chunk_index * 1024 + offset;
                        Some((
                            // Preserve literal app prefixes even when whole folder names fill a chunk.
                            kind == ItemKind::App
                                && !query.is_empty()
                                && name.starts_with(&normalized_query),
                            relevance,
                            kind == ItemKind::App && relevance >= MatchTier::Typo,
                            folder,
                            // An exact stem beats other file prefixes regardless of usage.
                            relevance == MatchTier::Prefix
                                && item.file_stem() == Some(normalized_query.as_str()),
                            score,
                            recent,
                            kind == ItemKind::App,
                            Reverse(index),
                        ))
                    })
                    .collect();
                if matches.len() > RESULT_LIMIT {
                    matches.select_nth_unstable_by(RESULT_LIMIT, |left, right| right.cmp(left));
                    matches.truncate(RESULT_LIMIT);
                }
                matches
            },
        )
        .flatten_iter()
        .collect();
    ranked.sort_unstable_by(|left, right| right.cmp(left));
    let items = ranked
        .into_iter()
        .take(RESULT_LIMIT)
        .map(|(_, match_tier, .., Reverse(index))| {
            let entry = &entries[index];
            SearchItem {
                name: entry.record.name.clone(),
                path: entry.record.path.clone(),
                category: entry.category,
                match_tier,
            }
        })
        .collect();
    SearchResponse { query_id, items }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_name_matches_include_single_edits_for_longer_queries() {
        let entries = prepare(vec![
            ItemRecord {
                name: "ChatGPT".into(),
                path: "/Applications/ChatGPT.app".into(),
                kind: ItemKind::App,
            },
            ItemRecord {
                name: "ChatGPT".into(),
                path: "/Projects/ChatGPT".into(),
                kind: ItemKind::Folder,
            },
        ]);
        let results = |query: &str| {
            search(
                &entries,
                &["/Projects".into()],
                &Ranking::default(),
                &SearchFilters::default(),
                query,
                SearchScope::All,
                1,
                &AtomicU32::new(1),
            )
            .items
        };
        for (query, tier) in [
            ("chat", MatchTier::Prefix),
            (" CHATGPT ", MatchTier::Exact),
            ("gpt", MatchTier::Substring),
            ("chagGPT", MatchTier::Typo),
            ("chaatgpt", MatchTier::Typo),
            ("chagpt", MatchTier::Typo),
            ("chatgptx", MatchTier::Typo),
            ("chagtpt", MatchTier::Typo),
            ("cgt", MatchTier::Fuzzy),
        ] {
            let items = results(query);
            assert_eq!(items[0].match_tier, tier, "{query}");
            assert_eq!(items[0].category, FileCategory::App, "{query}");
        }
        assert_eq!(results("chagGPT").len(), 1);
        assert!(results("chzzgpt").is_empty());
        assert!(one_edit_apart("café", "cafe"));
        assert!(one_edit_apart("首页", "页首"));
    }

    #[test]
    fn app_prefix_beats_full_folder_names_before_both_cutoffs() {
        let mut records: Vec<_> = (0..1100)
            .map(|i| ItemRecord {
                name: "cal".into(),
                path: format!("/Projects/{i}/cal"),
                kind: ItemKind::Folder,
            })
            .collect();
        records.push(ItemRecord {
            name: "Calendar".into(),
            path: "/Applications/Calendar.app".into(),
            kind: ItemKind::App,
        });
        let entries = prepare(records);
        let results = |scope| {
            search(
                &entries,
                &["/Projects".into()],
                &Ranking::default(),
                &SearchFilters::default(),
                "CAL",
                scope,
                1,
                &AtomicU32::new(1),
            )
            .items
        };
        let all = results(SearchScope::All);
        assert_eq!(all.len(), RESULT_LIMIT);
        assert_eq!(all[0].name, "Calendar");
        assert_eq!(all[0].match_tier, MatchTier::Prefix);
        assert_eq!(all[1].match_tier, MatchTier::Exact);
        assert_eq!(results(SearchScope::Files)[0].name, "cal");
    }

    #[test]
    fn app_prefix_survives_popular_file_matches_before_cutoff() {
        use crate::core::ranking::Usage;

        let mut ranking = Ranking::default();
        let mut records = vec![ItemRecord {
            name: "ChatGPT".into(),
            path: "/Applications/ChatGPT.app".into(),
            kind: ItemKind::App,
        }];
        let usage = ranking.history.entry(vec![]).or_default();
        for i in 0..1100 {
            let path = format!("/Projects/{i}/chat.md");
            usage.insert(path.clone(), Usage { weight: 100.0, last_open: now_ms() });
            records.push(ItemRecord {
                name: "chat.md".into(),
                path,
                kind: ItemKind::File,
            });
        }
        let result = search(
            &prepare(records),
            &["/Projects".into()],
            &ranking,
            &SearchFilters::default(),
            "chat",
            SearchScope::All,
            1,
            &AtomicU32::new(1),
        );
        assert_eq!(result.items.len(), RESULT_LIMIT);
        assert_eq!(result.items[0].name, "ChatGPT");
    }

    #[test]
    fn exact_filenames_and_stems_survive_popular_prefixes() {
        use crate::core::ranking::Usage;

        let mut ranking = Ranking::default();
        let usage = ranking.history.entry(vec![]).or_default();
        let mut records: Vec<_> = (0..1100)
            .map(|i| {
                let name = format!("assessment.md-{i}.md");
                let path = format!("D:/Documents/annual-self/{name}");
                usage.insert(
                    path.clone(),
                    Usage {
                        weight: 100.0,
                        last_open: now_ms(),
                    },
                );
                ItemRecord {
                    name,
                    path,
                    kind: ItemKind::File,
                }
            })
            .collect();
        records.push(ItemRecord {
            name: "assessment.md".into(),
            path: "D:/Documents/annual-self/assessment.md".into(),
            kind: ItemKind::File,
        });
        let entries = prepare(records);
        for (query, tier) in [
            ("ASSESSMENT.md", MatchTier::Exact),
            ("assessment", MatchTier::Prefix),
            ("annual-self assessment", MatchTier::QualifiedExact),
            (r"d:\Documents\annual-self\assessment.md", MatchTier::Exact),
        ] {
            let result = search(
                &entries,
                &["D:/Documents".into()],
                &ranking,
                &SearchFilters::default(),
                query,
                SearchScope::All,
                1,
                &AtomicU32::new(1),
            );
            assert_eq!(result.items[0].name, "assessment.md", "{query}");
            assert_eq!(result.items[0].match_tier, tier, "{query}");
        }
    }

    #[test]
    fn repeated_names_are_ranked_before_chunk_and_global_limits() {
        use crate::core::ranking::Usage;

        let mut records: Vec<_> = (0..1100)
            .map(|i| ItemRecord {
                name: "config.json".into(),
                path: format!("/Projects/{i}/config.json"),
                kind: ItemKind::File,
            })
            .collect();
        let usual = "/Projects/zzz/config.json";
        let shortcut = "/Projects/Beam-old/config.json";
        let target = "/Projects/Beam/config.json";
        let near = "/Projects/zzz/config.json.bak";
        for path in [usual, shortcut, target, near] {
            records.push(ItemRecord {
                name: path.rsplit('/').next().unwrap().into(),
                path: path.into(),
                kind: ItemKind::File,
            });
        }
        let entries = prepare(records);
        let mut ranking = Ranking::default();
        let usage = |weight| Usage { weight, last_open: now_ms() };
        let general = ranking.history.entry(vec![]).or_default();
        general.insert(usual.into(), usage(20.0));
        general.insert(shortcut.into(), usage(3.0));
        general.insert(near.into(), usage(100.0));
        let key = ranking.query_key("conf").unwrap();
        ranking.history.entry(key.to_vec()).or_default().insert(shortcut.into(), usage(3.0));
        let results = |query: &str| search(
            &entries, &["/Projects".into()], &ranking, &SearchFilters::default(),
            query, SearchScope::All, 1, &AtomicU32::new(1),
        ).items;
        let items = results("config.json");
        assert_eq!(items.len(), RESULT_LIMIT);
        assert_eq!(items[0].path, usual);
        assert_eq!(results(" CONF ")[0].path, shortcut);
        assert_eq!(results("beam config")[0].path, target);
        assert_eq!(results("config BEAM")[0].path, target);
        assert_eq!(results("Beam config.json")[0].path, target);
    }

    #[test]
    fn unified_search_includes_files_only_inside_indexed_roots() {
        let entries = prepare(vec![
            ItemRecord {
                name: "Calculator".into(),
                path: "/Applications/Calculator.app".into(),
                kind: ItemKind::App,
            },
            ItemRecord {
                name: "Budget.txt".into(),
                path: "/Projects/Calculator/Budget.txt".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "Calculator.txt".into(),
                path: "/ProjectsArchive/Calculator.txt".into(),
                kind: ItemKind::File,
            },
        ]);
        let roots = ["/Projects".to_owned()];
        let ranking = Ranking::default();
        let filters = SearchFilters::default();
        let latest = AtomicU32::new(1);
        let response = search(
            &entries,
            &roots,
            &ranking,
            &filters,
            "calculator",
            SearchScope::All,
            1,
            &latest,
        );

        let names: Vec<_> = response
            .items
            .iter()
            .map(|item| item.name.as_str())
            .collect();
        assert_eq!(names, ["Calculator", "Budget.txt"]);
        assert_eq!(
            search(
                &entries,
                &roots,
                &ranking,
                &filters,
                "budget",
                SearchScope::Files,
                1,
                &latest
            )
            .items
            .len(),
            1
        );
        assert!(search(
            &entries,
            &[],
            &ranking,
            &filters,
            "budget",
            SearchScope::Files,
            1,
            &latest
        )
        .items
        .is_empty());
    }

    #[test]
    fn search_filters_respect_presets_custom_extensions_and_all_files() {
        let entries = prepare(vec![
            ItemRecord {
                name: "Finder".into(),
                path: "/System/Applications/Finder.app".into(),
                kind: ItemKind::App,
            },
            ItemRecord {
                name: "Designs".into(),
                path: "/Work/Designs".into(),
                kind: ItemKind::Folder,
            },
            ItemRecord {
                name: "Hero.png".into(),
                path: "/Work/Hero.png".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "Backup.zip".into(),
                path: "/Work/Backup.zip".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "Mockup.sketch".into(),
                path: "/Work/Mockup.sketch".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "VoiceMemo.m4a".into(),
                path: "/Work/VoiceMemo.m4a".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "Demo.mp4".into(),
                path: "/Work/Demo.mp4".into(),
                kind: ItemKind::File,
            },
        ]);
        let roots = ["/Work".to_owned()];
        let ranking = Ranking::default();
        let latest = AtomicU32::new(1);

        // Default filters include Apps, Folders, Images; exclude Archives & custom .sketch
        let defaults = SearchFilters::default();
        let names: Vec<_> = search(&entries, &roots, &ranking, &defaults, "", SearchScope::All, 1, &latest)
            .items
            .into_iter()
            .map(|item| item.name)
            .collect();
        assert_eq!(names, ["Finder", "Designs", "Hero.png"]);

        // Adding a custom extension with leading dot and uppercase matches .sketch
        let custom = SearchFilters {
            applications: false,
            custom_extensions: vec![".SKETCH".into(), "sketch".into()],
            ..SearchFilters::default()
        }
        .normalized();
        assert_eq!(custom.custom_extensions, vec!["sketch"]);
        assert_eq!(
            custom.available_scopes(),
            [SearchScope::All, SearchScope::Files, SearchScope::Images]
        );
        let names: Vec<_> = search(&entries, &roots, &ranking, &custom, "", SearchScope::All, 1, &latest)
            .items
            .into_iter()
            .map(|item| item.name)
            .collect();
        assert_eq!(names, ["Designs", "Hero.png", "Mockup.sketch"]);

        // Enabling search_all_files includes .zip and .sketch even when presets are off
        let all_files = SearchFilters {
            applications: false,
            folders: false,
            documents: false,
            text: false,
            images: false,
            search_all_files: true,
            ..SearchFilters::default()
        };
        assert_eq!(
            all_files.available_scopes(),
            [
                SearchScope::All,
                SearchScope::Files,
                SearchScope::Images,
                SearchScope::Audio,
                SearchScope::Videos,
            ]
        );
        let names: Vec<_> = search(&entries, &roots, &ranking, &all_files, "", SearchScope::All, 1, &latest)
            .items
            .into_iter()
            .map(|item| item.name)
            .collect();
        assert_eq!(
            names,
            ["Backup.zip", "Demo.mp4", "Hero.png", "Mockup.sketch", "VoiceMemo.m4a"]
        );

        // Media scope tabs filter specifically to Images, Audio (voice), and Videos
        let media_enabled = SearchFilters {
            images: true,
            videos: true,
            custom_extensions: vec!["m4a".into()],
            ..SearchFilters::default()
        };
        assert_eq!(
            media_enabled.available_scopes(),
            [
                SearchScope::All,
                SearchScope::Apps,
                SearchScope::Files,
                SearchScope::Images,
                SearchScope::Audio,
                SearchScope::Videos,
            ]
        );
        let audio_names: Vec<_> =
            search(&entries, &roots, &ranking, &media_enabled, "", SearchScope::Audio, 1, &latest)
                .items
                .into_iter()
                .map(|item| item.name)
                .collect();
        assert_eq!(audio_names, ["VoiceMemo.m4a"]);

        let video_names: Vec<_> =
            search(&entries, &roots, &ranking, &media_enabled, "", SearchScope::Videos, 1, &latest)
                .items
                .into_iter()
                .map(|item| item.name)
                .collect();
        assert_eq!(video_names, ["Demo.mp4"]);

        let image_names: Vec<_> =
            search(&entries, &roots, &ranking, &media_enabled, "", SearchScope::Images, 1, &latest)
                .items
                .into_iter()
                .map(|item| item.name)
                .collect();
        assert_eq!(image_names, ["Hero.png"]);
    }
}
