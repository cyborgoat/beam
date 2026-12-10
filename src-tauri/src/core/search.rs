use std::{
    cmp::{Ordering as SortOrder, Reverse},
    collections::HashMap,
    path::Path,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc,
    },
};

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

#[derive(Clone, Copy, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum SearchScope {
    All,
    Apps,
    Files,
}

#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct ItemRecord {
    pub name: String,
    pub path: String,
    pub kind: ItemKind,
}

#[derive(Serialize, Type)]
pub struct SearchResponse {
    pub query_id: u32,
    pub items: Vec<ItemRecord>,
}

pub struct IndexedItem {
    pub record: ItemRecord,
    sort_name: String,
    name: Utf32String,
    path: Utf32String,
}

pub fn prepare(records: Vec<ItemRecord>) -> Vec<Arc<IndexedItem>> {
    let mut items: Vec<_> = records
        .into_iter()
        .map(|record| {
            Arc::new(IndexedItem {
                sort_name: record.name.to_lowercase(),
                name: Utf32String::from(record.name.as_str()),
                path: Utf32String::from(record.path.as_str()),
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

impl IndexedItem {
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

pub fn search(
    entries: &[Arc<IndexedItem>],
    roots: &[String],
    recents: &HashMap<String, i64>,
    query: &str,
    scope: SearchScope,
    query_id: u32,
    latest: &AtomicU32,
) -> SearchResponse {
    let query = query.trim();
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
                        };
                        if !included || !in_scope(&item.record, roots) {
                            return None;
                        }
                        let recent = recents.get(&item.record.path).copied().unwrap_or(0);
                        let score = if query.is_empty() {
                            0
                        } else if let Some(score) = pattern.score(item.name.slice(..), matcher) {
                            score.saturating_add(40)
                        } else {
                            pattern.score(item.path.slice(..), matcher)?
                        };
                        let index = chunk_index * 1024 + offset;
                        Some((score, recent, kind == ItemKind::App, Reverse(index)))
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
        .map(|(_, _, _, Reverse(index))| entries[index].record.clone())
        .collect();
    SearchResponse { query_id, items }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let recents = HashMap::new();
        let latest = AtomicU32::new(1);
        let response = search(
            &entries,
            &roots,
            &recents,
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
                &recents,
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
            &recents,
            "budget",
            SearchScope::Files,
            1,
            &latest
        )
        .items
        .is_empty());
    }
}
