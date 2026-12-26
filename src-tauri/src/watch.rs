use std::{
    collections::{BTreeMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        mpsc::{self, Receiver, Sender},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use notify::{event::ModifyKind, Config, Event, EventKind, PollWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Manager};

use crate::index::Index;

const BATCH_WINDOW: Duration = Duration::from_millis(250);
const MAX_BATCH_PATHS: usize = 1_024;
const POLL_INTERVAL: Duration = Duration::from_secs(2);

pub struct FileWatch(Mutex<WatchSet>);

pub enum Scan {
    Full,
    Changes { paths: HashSet<PathBuf>, apps: bool },
}

impl Scan {
    fn paths(paths: HashSet<PathBuf>) -> Self {
        Self::Changes { paths, apps: false }
    }

    pub fn merge(&mut self, scan: Self) {
        if let Self::Changes {
            paths: existing,
            apps,
        } = self
        {
            if let Self::Changes {
                paths,
                apps: refresh_apps,
            } = scan
            {
                *apps |= refresh_apps;
                existing.extend(paths);
                if existing.len() <= MAX_BATCH_PATHS {
                    return;
                }
            }
            *self = Self::Full;
        }
    }
}

impl FileWatch {
    pub fn start(app: &AppHandle) -> Result<(), String> {
        let (sender, receiver) = mpsc::channel();
        let watch = WatchSet::new(sender).map_err(|error| error.to_string())?;
        let app_handle = app.clone();
        thread::Builder::new()
            .name("beam-file-watch".into())
            .spawn(move || {
                while let Ok(first) = receiver.recv() {
                    let scan = receive_batch(&receiver, first);
                    if !matches!(&scan, Scan::Changes {paths, apps:false} if paths.is_empty()) {
                        Index::queue_scan(&app_handle, scan, false);
                    }
                }
            })
            .map_err(|error| error.to_string())?;
        #[cfg(windows)]
        if let Err(error) = crate::core::indexer::windows_apps::watch_registry(app.clone()) {
            eprintln!("Registry watcher unavailable: {error}");
        }
        app.manage(Self(Mutex::new(watch)));
        Ok(())
    }

    pub fn sync(
        &self,
        roots: &[String],
        app_roots: &[PathBuf],
        changed_paths: Option<&HashSet<PathBuf>>,
    ) -> Option<String> {
        self.0.lock().unwrap().sync(roots, app_roots, changed_paths)
    }

    pub fn expand_paths(&self, paths: HashSet<PathBuf>) -> HashSet<PathBuf> {
        self.0.lock().unwrap().expand_paths(paths)
    }
}

struct WatchSet {
    watcher: Box<dyn Watcher + Send>,
    sender: Sender<notify::Result<Event>>,
    registered: BTreeMap<PathBuf, RecursiveMode>,
    aliases: Vec<(PathBuf, PathBuf)>,
}

impl WatchSet {
    fn new(sender: Sender<notify::Result<Event>>) -> notify::Result<Self> {
        let watcher: Box<dyn Watcher + Send> = match notify::recommended_watcher(sender.clone()) {
            Ok(watcher) => Box::new(watcher),
            Err(_) => Box::new(polling_watcher(sender.clone())?),
        };
        Ok(Self {
            watcher,
            sender,
            registered: BTreeMap::new(),
            aliases: Vec::new(),
        })
    }

    fn sync(
        &mut self,
        roots: &[String],
        app_roots: &[PathBuf],
        changed_paths: Option<&HashSet<PathBuf>>,
    ) -> Option<String> {
        use RecursiveMode::{NonRecursive, Recursive};

        let mut desired = BTreeMap::new();
        self.aliases.clear();
        let mut register = |path: &Path, mode| {
            let Some(directory) = path.ancestors().find(|path| path.is_dir()) else {
                return;
            };
            let mode = if directory == path {
                mode
            } else {
                NonRecursive
            };
            let native = native_watch_path(directory);
            if native != directory {
                self.aliases.push((native.clone(), directory.to_path_buf()));
            }
            desired
                .entry(native)
                .and_modify(|current| {
                    if mode == Recursive {
                        *current = Recursive;
                    }
                })
                .or_insert(mode);
        };
        let recursive_roots = roots.iter().map(Path::new);
        // ReadDirectoryChangesW can cover an entire installation folder with one handle.
        #[cfg(windows)]
        let recursive_roots = recursive_roots.chain(app_roots.iter().map(PathBuf::as_path));
        for root in recursive_roots {
            register(root, Recursive);
            // Reattach when a selected folder is replaced.
            if let Some(parent) = root.parent() {
                register(parent, NonRecursive);
            }
        }
        #[cfg(not(windows))]
        for root in app_roots {
            for path in crate::core::indexer::application_watch_dirs(root) {
                register(&path, NonRecursive);
            }
        }

        let remove: Vec<_> = self
            .registered
            .iter()
            .filter(|(path, mode)| {
                desired.get(*path) != Some(*mode)
                    || changed_paths.is_some_and(|paths| {
                        path.ancestors().any(|ancestor| paths.contains(ancestor))
                    })
            })
            .map(|(path, _)| path.clone())
            .collect();
        if remove.is_empty() && desired == self.registered {
            return None;
        }

        let result = self.apply_registrations(&desired, remove).or_else(|_| {
            self.watcher = Box::new(polling_watcher(self.sender.clone())?);
            self.registered.clear();
            self.apply_registrations(&desired, Vec::new())
        });
        match result {
            Ok(error) => error,
            Err(reason) => {
                self.registered.clear();
                Some(format!("Live file indexing is unavailable: {reason}"))
            }
        }
    }

    fn apply_registrations(
        &mut self,
        desired: &BTreeMap<PathBuf, RecursiveMode>,
        remove: Vec<PathBuf>,
    ) -> notify::Result<Option<String>> {
        let mut error = None;
        let mut registrations = self.watcher.paths_mut();
        for path in remove {
            if let Err(reason) = registrations.remove(&path) {
                if !matches!(reason.kind, notify::ErrorKind::WatchNotFound) {
                    error = Some(format!(
                        "Could not stop watching {}: {reason}",
                        path.display()
                    ));
                }
            }
            self.registered.remove(&path);
        }
        for (path, mode) in desired {
            if self.registered.contains_key(path) {
                continue;
            }
            match registrations.add(path, *mode) {
                Ok(()) => {
                    self.registered.insert(path.clone(), *mode);
                }
                Err(reason) => {
                    error = Some(format!("Could not watch {}: {reason}", path.display()))
                }
            }
        }
        registrations.commit()?;
        Ok(error)
    }

    fn expand_paths(&self, paths: HashSet<PathBuf>) -> HashSet<PathBuf> {
        if self.aliases.is_empty() {
            return paths;
        }

        let mut expanded = paths.clone();
        for path in &paths {
            for (native, logical) in &self.aliases {
                if let Ok(relative) = path.strip_prefix(native) {
                    expanded.insert(logical.join(relative));
                }
            }
        }
        expanded
    }
}

fn polling_watcher(sender: Sender<notify::Result<Event>>) -> notify::Result<PollWatcher> {
    PollWatcher::new(
        sender,
        Config::default()
            .with_poll_interval(POLL_INTERVAL)
            .with_follow_symlinks(false),
    )
}

fn native_watch_path(path: &Path) -> PathBuf {
    // FSEvents reports canonical paths, including for watches opened through an alias.
    #[cfg(target_os = "macos")]
    if let Ok(path) = path.canonicalize() {
        return path;
    }
    path.to_path_buf()
}

fn receive_batch(events: &Receiver<notify::Result<Event>>, first: notify::Result<Event>) -> Scan {
    let deadline = Instant::now() + BATCH_WINDOW;
    let mut batch = Scan::paths(HashSet::new());
    add_event(&mut batch, first);
    while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
        let Ok(event) = events.recv_timeout(remaining) else {
            break;
        };
        add_event(&mut batch, event);
    }
    batch
}

fn add_event(batch: &mut Scan, event: notify::Result<Event>) {
    let Ok(event) = event else {
        batch.merge(Scan::Full);
        return;
    };
    if event.need_rescan() {
        batch.merge(Scan::Full);
        return;
    }

    let changes_names = matches!(
        event.kind,
        EventKind::Any
            | EventKind::Other
            | EventKind::Create(_)
            | EventKind::Remove(_)
            | EventKind::Modify(ModifyKind::Name(_) | ModifyKind::Any | ModifyKind::Other)
    );
    if changes_names {
        if event.paths.is_empty() {
            batch.merge(Scan::Full);
        } else {
            batch.merge(Scan::paths(event.paths.into_iter().collect()));
        }
    } else if matches!(event.kind, EventKind::Modify(_)) {
        let modified: HashSet<_> = event
            .paths
            .into_iter()
            .filter(|path| {
                path.is_file()
                    || path.ends_with(".gitignore")
                    || path.ends_with(".ignore")
                    || path.ends_with(".git/info/exclude")
            })
            .collect();
        batch.merge(Scan::paths(modified));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        core::{indexer::Changes, search::SearchScope},
        db::Database,
    };
    use std::{fs, sync::Arc};

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn application_events_update_search_without_file_roots() {
        let sandbox = tempfile::tempdir().unwrap();
        let root = sandbox.path().join("Applications");
        let folder = root.join("Utilities");
        fs::create_dir_all(&folder).unwrap();
        let app_roots = [root];
        let index = Index::with_app_roots(
            Database::open(Path::new(":memory:")).unwrap(),
            app_roots.to_vec(),
        )
        .unwrap();
        let (sender, receiver) = mpsc::channel();
        let mut watch = WatchSet::new(sender).unwrap();
        assert_eq!(watch.sync(&[], &app_roots, None), None);

        let mut wait_for_app = |expected: Option<&str>| {
            let deadline = Instant::now() + Duration::from_secs(8);
            loop {
                let event = receiver
                    .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .expect("timed out waiting for an application change");
                let paths = match receive_batch(&receiver, event) {
                    Scan::Changes { paths, .. } => watch.expand_paths(paths),
                    Scan::Full => HashSet::from(app_roots.clone()),
                };
                let changes = Changes::from_events(&[], &app_roots, &paths);
                if changes.is_empty() {
                    continue;
                }
                assert_eq!(watch.sync(&[], &app_roots, Some(&paths)), None);
                index.reconcile(&[], &app_roots, Arc::new(changes)).unwrap();
                let results = index.search("Beam".into(), SearchScope::Apps, 1);
                if results
                    .items
                    .iter()
                    .filter(|item| Path::new(&item.path).starts_with(&folder))
                    .map(|item| item.name.as_str())
                    .eq(expected)
                {
                    break;
                }
            }
        };

        let ext = if cfg!(target_os = "macos") {
            "app"
        } else {
            "exe"
        };
        let app = folder.join(format!("Beam Sample.{ext}"));
        let renamed = folder.join(format!("Beam Renamed.{ext}"));
        #[cfg(target_os = "macos")]
        fs::create_dir_all(app.join("Contents/Helper.app")).unwrap();
        #[cfg(target_os = "windows")]
        fs::write(&app, "").unwrap();
        wait_for_app(Some("Beam Sample"));
        fs::rename(&app, &renamed).unwrap();
        wait_for_app(Some("Beam Renamed"));
        #[cfg(target_os = "macos")]
        fs::remove_dir_all(&renamed).unwrap();
        #[cfg(target_os = "windows")]
        fs::remove_file(&renamed).unwrap();
        wait_for_app(None);
        assert!(index
            .db
            .lock()
            .unwrap()
            .items()
            .unwrap()
            .iter()
            .all(|item| !Path::new(&item.path).starts_with(&folder)));
    }

    #[test]
    fn filesystem_events_update_search_and_keep_unaffected_items() {
        let sandbox = tempfile::tempdir().unwrap();
        let root = sandbox.path().join("indexed");
        fs::create_dir(&root).unwrap();
        let roots = [root.to_str().unwrap().to_owned()];
        let anchor = root.join("Beam Anchor.txt");
        fs::write(&anchor, "").unwrap();

        let mut db = Database::open(Path::new(":memory:")).unwrap();
        db.replace_roots(&roots).unwrap();
        let index = Index::with_app_roots(db, vec![]).unwrap();
        let initial = Changes::from_events(&roots, &[], &HashSet::from([root.clone()]));
        assert!(index.reconcile(&roots, &[], Arc::new(initial)).unwrap());

        let (sender, receiver) = mpsc::channel();
        let mut watch = WatchSet::new(sender).unwrap();
        assert_eq!(watch.sync(&roots, &[], None), None);

        let wait_for_results = |expected: &[&Path]| {
            let deadline = Instant::now() + Duration::from_secs(8);
            loop {
                let result = index.search("beam".into(), SearchScope::Files, 1);
                let actual: HashSet<_> = result
                    .items
                    .iter()
                    .map(|item| Path::new(&item.path))
                    .collect();
                if actual == expected.iter().copied().collect() {
                    break;
                }
                let event = receiver
                    .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .expect("timed out waiting for search results to reflect a file change");
                let paths = match receive_batch(&receiver, event) {
                    Scan::Changes { paths, .. } => watch.expand_paths(paths),
                    Scan::Full => HashSet::from([root.clone()]),
                };
                let changes = Changes::from_events(&roots, &[], &paths);
                index.reconcile(&roots, &[], Arc::new(changes)).unwrap();
            }
        };

        let before = root.join("Before");
        fs::create_dir(&before).unwrap();
        fs::write(before.join("Beam Notes.txt"), "").unwrap();
        wait_for_results(&[&anchor, &before.join("Beam Notes.txt")]);

        let after = root.join("After");
        fs::rename(&before, &after).unwrap();
        let renamed_file = after.join("Beam Notes.txt");
        wait_for_results(&[&anchor, &renamed_file]);
        assert!(index
            .db
            .lock()
            .unwrap()
            .item(before.join("Beam Notes.txt").to_str().unwrap())
            .unwrap()
            .is_none());

        let moved_file = root.join("Beam Follow-up.txt");
        fs::rename(&renamed_file, &moved_file).unwrap();
        wait_for_results(&[&anchor, &moved_file]);
        fs::remove_file(moved_file).unwrap();
        wait_for_results(&[&anchor]);
    }
}
