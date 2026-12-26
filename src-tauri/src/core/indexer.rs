use std::{
    collections::{hash_map::Entry as MapEntry, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
};

use ignore::WalkBuilder;
use walkdir::WalkDir;

use super::search::{ItemKind, ItemRecord};

#[cfg(any(windows, test))]
pub(crate) mod windows_apps;

const APP_MAX_DEPTH: usize = 5;

#[derive(Clone)]
pub struct Changes {
    targets: HashSet<PathBuf>,
    parents: HashSet<PathBuf>,
    pub refresh_apps: bool,
}

impl Changes {
    pub fn from_events(roots: &[String], app_roots: &[PathBuf], paths: &HashSet<PathBuf>) -> Self {
        // Installed programs often write logs and caches beside their binaries.
        // Keep ordinary file writes out of the Windows app reconciliation pass.
        let refresh_apps = cfg!(windows)
            && paths.iter().any(|path| {
                app_roots.iter().any(|root| {
                    root.starts_with(path)
                        || path.strip_prefix(root).is_ok_and(|relative| {
                            relative.components().count() <= APP_MAX_DEPTH
                                && !relative
                                    .components()
                                    .any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
                                && (app_extension(path) || !path.is_file())
                        })
                })
            });
        let targets: HashSet<_> = paths
            .iter()
            .cloned()
            .map(|path| {
                if path.ends_with(".git/info/exclude") {
                    path.ancestors().nth(3).unwrap().to_path_buf()
                } else if matches!(
                    path.file_name().and_then(|name| name.to_str()),
                    Some(".gitignore" | ".ignore")
                ) {
                    path.parent().unwrap_or(&path).to_path_buf()
                } else {
                    path
                }
            })
            .filter(|path| {
                (!cfg!(windows)
                    && app_roots
                        .iter()
                        .any(|root| path.starts_with(root) || root.starts_with(path)))
                    || roots.iter().any(|root| {
                        Path::new(root).starts_with(path)
                            || path.strip_prefix(root).is_ok_and(|relative| {
                                !relative.components().any(|component| {
                                    component.as_os_str().to_str().is_some_and(is_excluded)
                                })
                            })
                    })
            })
            .collect();
        let parents = targets
            .iter()
            .flat_map(|path| path.ancestors().skip(1).map(Path::to_path_buf))
            .collect();
        Self {
            targets,
            parents,
            refresh_apps,
        }
    }

    pub fn is_empty(&self) -> bool {
        !self.refresh_apps && self.targets.is_empty()
    }

    pub fn affects(&self, path: &Path) -> bool {
        path.ancestors()
            .any(|ancestor| self.targets.contains(ancestor))
    }

    pub fn should_visit(&self, path: &Path) -> bool {
        self.parents.contains(path) || self.affects(path)
    }
}

fn is_excluded(name: &str) -> bool {
    matches!(name, "node_modules" | "target" | ".git" | ".DS_Store")
}

fn application_entries(root: &Path) -> impl Iterator<Item = walkdir::DirEntry> {
    let mut walker = WalkDir::new(root)
        .min_depth(1)
        .max_depth(APP_MAX_DEPTH)
        .into_iter();
    std::iter::from_fn(move || {
        while let Some(entry) = walker.next() {
            let Ok(entry) = entry else { continue };
            let hidden = entry.file_name().to_string_lossy().starts_with('.');
            if entry.file_type().is_dir() && (hidden || app_extension(entry.path())) {
                walker.skip_current_dir();
            }
            if !hidden && (entry.file_type().is_file() || entry.file_type().is_dir()) {
                return Some(entry);
            }
        }
        None
    })
}

// Watch each directory that can contain an app, without polling entire bundles.
#[cfg(not(windows))]
pub fn application_watch_dirs(root: &Path) -> impl Iterator<Item = PathBuf> {
    std::iter::once(root.to_path_buf()).chain(
        application_entries(root)
            .filter(|entry| {
                entry.depth() < APP_MAX_DEPTH
                    && entry.file_type().is_dir()
                    && !app_extension(entry.path())
            })
            .map(walkdir::DirEntry::into_path),
    )
}

pub fn discover(
    roots: &[String],
    app_roots: &[PathBuf],
    changes: Option<Arc<Changes>>,
) -> HashMap<String, ItemRecord> {
    #[cfg(windows)]
    let mut items = if changes.as_ref().is_none_or(|changes| changes.refresh_apps) {
        windows_apps::discover(app_roots)
    } else {
        HashMap::new()
    };
    #[cfg(not(windows))]
    let mut items = HashMap::new();
    #[cfg(not(windows))]
    for root in app_roots {
        if changes
            .as_ref()
            .is_some_and(|changes| !changes.should_visit(root))
        {
            continue;
        }
        for entry in application_entries(root) {
            if app_extension(entry.path())
                && changes
                    .as_ref()
                    .is_none_or(|changes| changes.affects(entry.path()))
            {
                insert(&mut items, entry.path(), ItemKind::App);
            }
        }
    }
    discover_files(&mut items, roots, changes);
    items
}

pub(crate) fn discover_files(
    items: &mut HashMap<String, ItemRecord>,
    roots: &[String],
    changes: Option<Arc<Changes>>,
) {
    for root in roots {
        if changes
            .as_ref()
            .is_some_and(|changes| !changes.should_visit(Path::new(root)))
        {
            continue;
        }
        let visit = changes.clone();
        let mut walker = WalkBuilder::new(root);
        walker
            .require_git(false)
            .follow_links(false)
            .filter_entry(move |entry| {
                entry.depth() == 0
                    || (!entry.path().parent().is_some_and(app_extension)
                        && !entry.file_name().to_str().is_some_and(is_excluded)
                        && visit
                            .as_ref()
                            .is_none_or(|changes| changes.should_visit(entry.path())))
            });
        for entry in walker.build().filter_map(Result::ok) {
            if changes
                .as_ref()
                .is_some_and(|changes| !changes.affects(entry.path()))
            {
                continue;
            }
            let Some(file_type) = entry.file_type() else {
                continue;
            };
            let kind = if file_type.is_dir() {
                ItemKind::Folder
            } else if file_type.is_file() {
                ItemKind::File
            } else {
                continue;
            };
            insert(items, entry.path(), kind);
        }
    }
}

fn insert(items: &mut HashMap<String, ItemRecord>, path: &Path, kind: ItemKind) {
    let Some(path_string) = path.to_str() else {
        return;
    };
    #[cfg(target_os = "windows")]
    let key = path_string.replace('/', "\\");
    #[cfg(not(target_os = "windows"))]
    let key = path_string.to_owned();
    if let MapEntry::Vacant(entry) = items.entry(key.clone()) {
        let label = if kind == ItemKind::App {
            path.file_stem()
        } else {
            path.file_name()
        };
        entry.insert(ItemRecord {
            name: label
                .and_then(|name| name.to_str())
                .unwrap_or(&key)
                .to_owned(),
            path: key,
            kind,
        });
    }
}

fn app_extension(path: &Path) -> bool {
    let Some(extension) = path.extension().and_then(|value| value.to_str()) else {
        return false;
    };

    if cfg!(target_os = "macos") {
        extension.eq_ignore_ascii_case("app")
    } else if cfg!(target_os = "windows") {
        ["lnk", "exe"]
            .iter()
            .any(|app| extension.eq_ignore_ascii_case(app))
    } else {
        false
    }
}

pub fn application_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    #[cfg(target_os = "macos")]
    {
        roots.extend(
            [
                "/Applications",
                "/System/Applications",
                "/System/Library/CoreServices/Applications",
            ]
            .map(PathBuf::from),
        );
        if let Some(home) = std::env::var_os("HOME") {
            roots.push(PathBuf::from(home).join("Applications"));
        }
    }
    #[cfg(target_os = "windows")]
    roots.extend(windows_apps::programs());
    roots
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{
        ranking::Ranking,
        search::{prepare, search, MatchTier, SearchFilters, SearchScope, SearchToken},
    };
    use std::{fs, sync::atomic::AtomicU32};

    #[test]
    fn deep_files_are_included_in_scans_and_live_updates() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Documents");
        let folder = root.join("Personal/2026/Performance/2026H2/annual-self");
        fs::create_dir_all(folder.join("target")).unwrap();
        let file = folder.join("assessment.md");
        let excluded = folder.join("target/assessment.md");
        fs::write(&file, "").unwrap();
        fs::write(&excluded, "").unwrap();
        let roots = [root.to_str().unwrap().to_owned()];
        let mut items = HashMap::new();
        discover_files(&mut items, &roots, None);
        let contains = |items: &HashMap<String, ItemRecord>, path: &Path| {
            items.values().any(|item| Path::new(&item.path) == path)
        };
        assert!(!contains(&items, &excluded));
        let results = search(
            &prepare(items.into_values().collect()),
            &roots,
            &Ranking::default(),
            &SearchFilters::default(),
            "assessment.md",
            SearchScope::All,
            SearchToken::new(1, &AtomicU32::new(1)),
        );
        assert_eq!(results.items.len(), 1);
        assert_eq!(Path::new(&results.items[0].path), file);
        assert_eq!(results.items[0].match_tier, MatchTier::Exact);

        let renamed = folder.join("updated.md");
        fs::rename(&file, &renamed).unwrap();
        let paths = HashSet::from([file.clone(), renamed.clone(), excluded.clone()]);
        let changes = Arc::new(Changes::from_events(&roots, &[], &paths));
        assert!(changes.affects(&file));
        assert!(!changes.affects(&excluded));
        let updated = discover(&roots, &[], Some(changes));
        assert_eq!(updated.len(), 1);
        assert!(contains(&updated, &renamed));
    }
}
