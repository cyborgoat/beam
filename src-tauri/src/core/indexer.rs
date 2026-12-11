use std::{
    collections::{hash_map::Entry as MapEntry, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
};

use ignore::WalkBuilder;
use walkdir::WalkDir;

use super::search::{ItemKind, ItemRecord};

const MAX_DEPTH: usize = 5;

pub struct Changes {
    targets: HashSet<PathBuf>,
    parents: HashSet<PathBuf>,
}

impl Changes {
    pub fn from_events(roots: &[String], paths: &HashSet<PathBuf>) -> Self {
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
                roots.iter().any(|root| {
                    Path::new(root).starts_with(path)
                        || path.strip_prefix(root).is_ok_and(|relative| {
                            relative.components().count() <= MAX_DEPTH
                                && !relative.components().any(|component| {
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
        Self { targets, parents }
    }

    pub fn is_empty(&self) -> bool {
        self.targets.is_empty()
    }

    pub fn affects(&self, path: &Path) -> bool {
        path.ancestors()
            .any(|ancestor| self.targets.contains(ancestor))
    }

    fn should_visit(&self, path: &Path) -> bool {
        self.parents.contains(path) || self.affects(path)
    }
}

fn is_excluded(name: &str) -> bool {
    matches!(name, "node_modules" | "target" | ".git" | ".DS_Store")
}

pub fn discover(roots: &[String]) -> Vec<ItemRecord> {
    let mut items = HashMap::new();
    for root in application_roots() {
        let mut walker = WalkDir::new(root)
            .min_depth(1)
            .max_depth(MAX_DEPTH)
            .into_iter();
        while let Some(entry) = walker.next() {
            let Ok(entry) = entry else { continue };
            if entry.file_name().to_string_lossy().starts_with('.') {
                if entry.file_type().is_dir() {
                    walker.skip_current_dir();
                }
                continue;
            }
            if app_extension(entry.path())
                && (entry.file_type().is_file() || entry.file_type().is_dir())
            {
                insert(&mut items, entry.path(), ItemKind::App);
                if entry.file_type().is_dir() {
                    walker.skip_current_dir();
                }
            }
        }
    }

    discover_files(&mut items, roots, None);
    items.into_values().collect()
}

pub fn discover_changes(roots: &[String], changes: Arc<Changes>) -> HashMap<String, ItemRecord> {
    let mut items = HashMap::new();
    discover_files(&mut items, roots, Some(changes));
    items
}

fn discover_files(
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
            .max_depth(Some(MAX_DEPTH))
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
    for variable in ["ProgramData", "APPDATA"] {
        if let Some(base) = std::env::var_os(variable) {
            roots.push(
                PathBuf::from(base)
                    .join("Microsoft")
                    .join("Windows")
                    .join("Start Menu")
                    .join("Programs"),
            );
        }
    }
    roots.into_iter().filter(|path| path.is_dir()).collect()
}
