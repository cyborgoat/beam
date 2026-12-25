use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex, RwLock,
    },
};

use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    core::{
        filters::Query,
        indexer::{self, Changes},
        ranking::{now_ms, Ranking, RankingSettings},
        search::{self, IndexedItem, ItemKind, SearchFilters, SearchResponse, SearchScope},
    },
    db::Database,
    watch::{FileWatch, Scan},
};

#[derive(Default)]
struct Refresh {
    running: bool,
    indexing: bool,
    pending: Option<Scan>,
    error: Option<String>,
    watch_error: Option<String>,
}

#[derive(Serialize, Type)]
pub struct IndexStatus {
    roots: Vec<String>,
    application_roots: Vec<String>,
    indexing: bool,
    app_count: u32,
    file_count: u32,
    available_scopes: Vec<SearchScope>,
    filters: SearchFilters,
    error: Option<String>,
}

pub struct Index {
    pub db: Mutex<Database>,
    pub roots: RwLock<Vec<String>>,
    ranking: RwLock<Arc<Ranking>>,
    pub filters: RwLock<SearchFilters>,
    entries: RwLock<Arc<Vec<Arc<IndexedItem>>>>,
    refresh: Mutex<Refresh>,
    latest_query: AtomicU32,
}

impl Index {
    pub fn new(db: Database) -> rusqlite::Result<Self> {
        let roots = db.roots()?;
        let ranking = db.ranking()?;
        let filters = db.search_filters()?;
        Ok(Self {
            db: Mutex::new(db),
            roots: RwLock::new(roots),
            ranking: RwLock::new(Arc::new(ranking)),
            filters: RwLock::new(filters),
            entries: RwLock::default(),
            refresh: Mutex::default(),
            latest_query: AtomicU32::new(0),
        })
    }

    pub fn status(&self) -> IndexStatus {
        let refresh = self.refresh.lock().unwrap();
        let entries = self.entries.read().unwrap();
        let filters = self.filters.read().unwrap().clone();
        let roots = self.roots.read().unwrap().clone();
        let mut app_count = 0u32;
        let mut file_count = 0u32;
        for item in entries.iter() {
            if !filters.matches(item) || !search::in_scope(&item.record, &roots) {
                continue;
            }
            match item.record.kind {
                ItemKind::App => app_count += 1,
                ItemKind::File | ItemKind::Folder => file_count += 1,
            }
        }
        let application_roots = indexer::application_roots()
            .into_iter()
            .filter(|path| path.is_dir())
            .filter_map(|path| path.to_str().map(str::to_owned))
            .collect();
        IndexStatus {
            roots,
            application_roots,
            indexing: refresh.indexing,
            app_count,
            file_count,
            available_scopes: filters.available_scopes(),
            filters,
            error: refresh
                .error
                .clone()
                .or_else(|| refresh.watch_error.clone()),
        }
    }

    pub fn set_filters(
        &self,
        app: &AppHandle,
        filters: SearchFilters,
    ) -> rusqlite::Result<IndexStatus> {
        let normalized = filters.normalized();
        self.db.lock().unwrap().save_search_filters(&normalized)?;
        *self.filters.write().unwrap() = normalized;
        emit_update(app);
        Ok(self.status())
    }

    pub fn replace_roots(
        &self,
        app: &AppHandle,
        expected: &[String],
        next: Vec<String>,
    ) -> Result<IndexStatus, String> {
        self.store_roots(expected, next)?;
        Self::queue_refresh(app, false);
        emit_update(app);
        Ok(self.status())
    }

    // Validation may have waited on a network drive. Never overwrite a newer edit.
    fn store_roots(&self, expected: &[String], mut next: Vec<String>) -> Result<(), String> {
        next.sort();
        let mut db = self.db.lock().unwrap();
        let mut roots = self.roots.write().unwrap();
        if *roots != expected {
            return Err("Search folders changed. Please try again.".into());
        }
        db.replace_roots(&next).map_err(crate::error_message)?;
        *roots = next;
        Ok(())
    }

    pub fn set_watch_error(&self, error: Option<String>) {
        self.refresh.lock().unwrap().watch_error = error;
    }

    pub fn record_open(&self, path: &str, query: &str) -> rusqlite::Result<()> {
        let mut db = self.db.lock().unwrap();
        let update = db.record_open(&self.ranking.read().unwrap(), path, query, now_ms())?;
        update.apply(Arc::make_mut(&mut self.ranking.write().unwrap()), path);
        Ok(())
    }

    pub fn set_ranking(&self, settings: RankingSettings) -> rusqlite::Result<()> {
        let db = self.db.lock().unwrap();
        db.save_ranking_settings(settings)?;
        Arc::make_mut(&mut self.ranking.write().unwrap()).settings = settings;
        Ok(())
    }

    pub fn clear_search_history(&self) -> rusqlite::Result<()> {
        let mut db = self.db.lock().unwrap();
        let key = db.clear_search_history()?;
        let mut ranking = self.ranking.write().unwrap();
        *ranking = Arc::new(Ranking {
            key,
            settings: ranking.settings,
            ..Ranking::default()
        });
        Ok(())
    }

    pub fn is_current_search(&self, id: u32) -> bool {
        self.latest_query.load(Ordering::Relaxed) == id
    }

    pub fn search(&self, query: Query<'_>, scope: SearchScope, id: u32) -> SearchResponse {
        self.latest_query.fetch_max(id, Ordering::Relaxed);
        let entries = Arc::clone(&self.entries.read().unwrap());
        let roots = self.roots.read().unwrap().clone();
        let ranking = self.ranking.read().unwrap().clone();
        let filters = self.filters.read().unwrap().clone();
        search::search(
            &entries,
            &roots,
            &ranking,
            &filters,
            query,
            scope,
            search::SearchToken::new(id, &self.latest_query),
        )
    }

    pub fn queue_refresh(app: &AppHandle, load_cache: bool) {
        Self::queue_scan(app, Scan::Full, load_cache);
    }

    pub fn queue_scan(app: &AppHandle, scan: Scan, load_cache: bool) {
        let index = app.state::<Self>();
        let full = matches!(scan, Scan::Full);
        let (start_worker, announce) = {
            let mut refresh = index.refresh.lock().unwrap();
            if let Some(pending) = &mut refresh.pending {
                pending.merge(scan);
            } else {
                refresh.pending = Some(scan);
            }
            let start_worker = !refresh.running;
            let announce = full && !refresh.indexing;
            refresh.running = true;
            refresh.indexing |= full;
            (start_worker, announce)
        };
        if announce {
            emit_update(app);
        }
        if !start_worker {
            return;
        }
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let index = app.state::<Self>();
            if load_cache {
                let cached = index.db.lock().unwrap().items();
                if let Ok(records) = cached {
                    *index.entries.write().unwrap() = Arc::new(search::prepare(records));
                    emit_update(&app);
                }
            }
            loop {
                let scan = index.refresh.lock().unwrap().pending.take().unwrap();
                let full = matches!(scan, Scan::Full);
                let (result, watch_changed) = index.scan(&app, scan);
                let (changed, error) = match result {
                    Ok(changed) => (changed, None),
                    Err(error) => (false, Some(error.to_string())),
                };
                let mut refresh = index.refresh.lock().unwrap();
                let mut should_notify = full || changed || watch_changed || refresh.error != error;
                refresh.error = error;
                let idle = refresh.pending.is_none();
                if idle {
                    should_notify |= refresh.indexing;
                    refresh.running = false;
                    refresh.indexing = false;
                }
                drop(refresh);
                if should_notify {
                    emit_update(&app);
                }
                if idle {
                    break;
                }
            }
        });
    }

    fn scan(&self, app: &AppHandle, scan: Scan) -> (rusqlite::Result<bool>, bool) {
        let roots = self.roots.read().unwrap().clone();
        let app_roots = indexer::application_roots();
        let watcher = app.try_state::<FileWatch>();
        let (changes, paths) = match scan {
            Scan::Full => (None, None),
            Scan::Paths(paths) => {
                let expanded = match &watcher {
                    Some(watcher) => watcher.expand_paths(paths),
                    None => paths,
                };
                let changes = Changes::from_events(&roots, &app_roots, &expanded);
                if changes.is_empty() {
                    return (Ok(false), false);
                }
                (Some(Arc::new(changes)), Some(expanded))
            }
        };
        let rebuild = paths.as_ref().is_none_or(|paths| {
            roots.iter().any(|root| {
                Path::new(root)
                    .ancestors()
                    .any(|ancestor| paths.contains(ancestor))
            })
        });
        let apps_changed = changes
            .as_ref()
            .is_some_and(|changes| app_roots.iter().any(|root| changes.should_visit(root)));
        let watch_changed = watcher
            .filter(|_| rebuild || apps_changed)
            .is_some_and(|watcher| {
                let error = watcher.sync(&roots, &app_roots, paths.as_ref());
                let mut refresh = self.refresh.lock().unwrap();
                let changed = refresh.watch_error != error;
                refresh.watch_error = error;
                changed
            });
        let result = match changes {
            Some(changes) if !rebuild => self.reconcile(&roots, &app_roots, changes),
            _ => self.rebuild(&roots, &app_roots),
        };
        (result, watch_changed)
    }

    fn rebuild(&self, roots: &[String], app_roots: &[PathBuf]) -> rusqlite::Result<bool> {
        let records = indexer::discover(roots, app_roots, None)
            .into_values()
            .collect::<Vec<_>>();
        let entries = search::prepare(records.clone());
        let mut db = self.db.lock().unwrap();
        if *self.roots.read().unwrap() != roots {
            return Ok(false);
        }
        db.replace_items(&records)?;
        *self.entries.write().unwrap() = Arc::new(entries);
        Ok(true)
    }

    pub(crate) fn reconcile(
        &self,
        roots: &[String],
        app_roots: &[PathBuf],
        changes: Arc<Changes>,
    ) -> rusqlite::Result<bool> {
        let previous = Arc::clone(&self.entries.read().unwrap());
        let mut discovered = indexer::discover(roots, app_roots, Some(changes.clone()));
        let mut entries = Vec::with_capacity(previous.len());
        let mut removed = Vec::new();
        let mut updated = Vec::new();
        for item in previous.iter() {
            let record = &item.record;
            if !changes.affects(Path::new(&record.path)) {
                entries.push(item.clone());
            } else {
                match discovered.remove(&record.path) {
                    Some(current) if current == *record && item.modified.get().is_none() => {
                        entries.push(item.clone())
                    }
                    Some(current) => updated.push(current),
                    None => removed.push(record.path.as_str()),
                }
            }
        }
        updated.extend(discovered.into_values());
        if removed.is_empty() && updated.is_empty() {
            return Ok(false);
        }
        entries.extend(search::prepare(updated.clone()));
        search::sort_items(&mut entries);

        let mut db = self.db.lock().unwrap();
        if *self.roots.read().unwrap() != roots {
            return Ok(false);
        }
        db.apply_changes(&removed, &updated)?;
        *self.entries.write().unwrap() = Arc::new(entries);
        Ok(true)
    }
}

fn emit_update(app: &AppHandle) {
    let _ = app.emit("launcher://index-updated", ());
}

#[test]
fn search_folders_persist_and_limit_cached_results_before_rescan() {
    let sandbox = tempfile::tempdir().unwrap();
    let path = sandbox.path().join("index.sqlite");
    let first = sandbox.path().join("First");
    let second = sandbox.path().join("Second");
    for folder in [&first, &second] {
        std::fs::create_dir(folder).unwrap();
        std::fs::write(folder.join("document.txt"), "").unwrap();
    }
    let roots = vec![first.to_str().unwrap().to_owned()];
    let replacement = vec![second.to_str().unwrap().to_owned()];
    let mut db = Database::open(&path).unwrap();
    db.replace_roots(&roots).unwrap();
    let index = Index::new(db).unwrap();
    let filters = index.status().filters;
    let scan = |folders: &[String]| {
        let changed = folders.iter().map(std::path::PathBuf::from).collect();
        index
            .reconcile(
                folders,
                &[],
                Arc::new(Changes::from_events(folders, &[], &changed)),
            )
            .unwrap()
    };
    assert!(scan(&roots));
    assert!(index.status().file_count > 0);
    index.store_roots(&roots, replacement.clone()).unwrap();
    assert_eq!(index.status().file_count, 0);
    assert!(index.store_roots(&roots, vec![]).is_err());
    assert_eq!(index.db.lock().unwrap().roots().unwrap(), replacement);
    assert!(scan(&replacement));
    assert!(index.status().file_count > 0);
    index.store_roots(&replacement, vec![]).unwrap();
    assert_eq!(index.status().file_count, 0);
    drop(index);

    let db = Database::open(&path).unwrap();
    assert!(db.defaults_seeded().unwrap());
    assert!(db.roots().unwrap().is_empty());
    assert_eq!(db.search_filters().unwrap(), filters);
}
