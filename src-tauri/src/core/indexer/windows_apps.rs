//! Windows discovery policy shared by Start Menu, registry and custom locations.
use super::{HashMap, ItemKind, ItemRecord};
use std::path::{Path, PathBuf};

#[cfg(windows)]
mod native;
#[cfg(windows)]
pub(crate) use native::{discover, programs, watch_registry};

fn maintenance(title: &str) -> bool {
    let lower = title.to_lowercase();
    let mut words = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty());
    let first = words.next().unwrap_or("");
    let last = words
        .rfind(|word| {
            !matches!(
                *word,
                "x86" | "x64" | "arm64" | "win32" | "win64" | "32bit" | "64bit"
            ) && !word.bytes().all(|b| b.is_ascii_digit())
        })
        .unwrap_or(first);
    if first.starts_with("uninstall")
        || first.starts_with("卸载")
        || matches!(
            first,
            "uninst" | "setup" | "install" | "installer" | "updater" | "msiexec"
        )
        || first
            .strip_prefix("unins")
            .is_some_and(|n| n.bytes().all(|b| b.is_ascii_digit()))
        || matches!(
            last,
            "setup"
                | "installer"
                | "install"
                | "uninstall"
                | "uninstaller"
                | "updater"
                | "update"
                | "helper"
                | "service"
                | "uninst"
                | "crashpad"
                | "卸载程序"
        )
    {
        return true;
    }
    let compact: String = lower.chars().filter(|c| c.is_alphanumeric()).collect();
    [
        "crashreporter",
        "crashpadhandler",
        "crashhandler",
        "crashreportclient",
        "uninstall",
        "uninstaller",
        "updater",
        "installer",
        "helper",
        "service",
        "setup",
    ]
    .iter()
    .any(|end| {
        compact
            .trim_end_matches(|c: char| c.is_ascii_digit())
            .ends_with(end)
    }) || title.ends_with("Install")
        || title.ends_with("Update")
}

fn installed_executable(root: &Path, name: &str) -> Option<PathBuf> {
    // Look only in the product directory and its bin folder, and require an unambiguous match.
    let normalize = |s: &str| {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .collect::<String>()
            .to_lowercase()
    };
    let product = normalize(name);
    let mut matching = [root.to_path_buf(), root.join("bin")]
        .into_iter()
        .flat_map(|dir| std::fs::read_dir(dir).into_iter().flatten().flatten())
        .map(|entry| entry.path())
        .filter(|p| {
            p.file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(|s| normalize(s) == product)
                && p.extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
                && p.is_file()
        });
    let path = matching.next()?;
    matching.next().is_none().then_some(path)
}

fn path_key(path: &str) -> String {
    let normalized = path.replace('/', "\\");
    normalized
        .strip_prefix(r"\\?\")
        .unwrap_or(&normalized)
        .to_lowercase()
}

// DisplayIcon can be a quoted resource with a signed icon index. It is never a command line.
fn icon_executable(raw: &str) -> Option<&str> {
    let raw = raw.trim();
    let path = match raw.rsplit_once(',') {
        Some((path, index)) if index.trim().parse::<i32>().is_ok() => path.trim(),
        _ => raw,
    };
    let path = path
        .strip_prefix('"')
        .and_then(|p| p.strip_suffix('"'))
        .unwrap_or(path);
    (!path.contains('"') && path.to_ascii_lowercase().ends_with(".exe")).then_some(path)
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Source {
    StartShortcut,
    CustomShortcut,
    Product,
    AppPath,
    Executable,
}

#[derive(Default)]
struct Candidates(HashMap<(String, String), (Source, ItemRecord)>);

impl Candidates {
    fn add(&mut self, source: Source, name: &str, path: &str, target: &str, args: String) {
        let target_name = target.rsplit(['\\', '/']).next().unwrap_or(target);
        let stem = target_name
            .rsplit_once('.')
            .map_or(target_name, |(stem, _)| stem);
        // Some Start Menu links use an updater to launch a named app.
        let mut parts = args.split_whitespace();
        let launches_app = stem.eq_ignore_ascii_case("update")
            && parts
                .next()
                .is_some_and(|arg| arg.eq_ignore_ascii_case("--processStart"))
            && args
                .to_ascii_lowercase()
                .trim_end_matches('"')
                .ends_with(".exe");
        if name.trim().is_empty()
            || maintenance(name)
            || (maintenance(stem) && !launches_app)
            || args.split_whitespace().any(|part| {
                matches!(
                    part.to_ascii_lowercase().as_str(),
                    "/uninstall" | "--uninstall" | "-uninstall" | "/remove"
                )
            })
        {
            return;
        }
        let key = (path_key(target), args);
        if let Some((old, item)) = self.0.get(&key) {
            if (*old, item.path.as_str()) <= (source, path) {
                return;
            }
        }
        self.0.insert(
            key,
            (
                source,
                ItemRecord {
                    name: name.to_owned(),
                    path: path.replace('/', "\\"),
                    kind: ItemKind::App,
                },
            ),
        );
    }

    fn records(self) -> HashMap<String, ItemRecord> {
        self.0
            .into_values()
            .map(|(_, item)| (item.path.clone(), item))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_titles_and_targets_from_every_source() {
        let mut apps = Candidates::default();
        for source in [
            Source::StartShortcut,
            Source::CustomShortcut,
            Source::Product,
            Source::AppPath,
            Source::Executable,
        ] {
            for name in [
                "Setup",
                "Writer-Setup-x64",
                "UninstallWriter",
                "Uninstall Writer",
                "unins000",
                "Writer Installer",
                "WriterUpdater",
                "Writer Helper",
                "WriterService",
                "crashpad_handler",
                "CrashReporter",
            ] {
                apps.add(source, name, "Writer.lnk", "Writer.exe", String::new());
                apps.add(
                    source,
                    "Writer",
                    "Writer.lnk",
                    &format!("{name}.exe"),
                    String::new(),
                );
            }
        }
        assert!(apps.records().is_empty());
        for name in [
            "HelpDesk",
            "Service Studio",
            "Developer Tools",
            "Game Launcher",
        ] {
            assert!(!maintenance(name));
        }
    }

    #[test]
    fn prefers_shortcuts_but_keeps_distinct_launch_modes_and_drives() {
        let mut apps = Candidates::default();
        let target = r"D:\Apps\Writer.exe";
        apps.add(Source::AppPath, "Writer", target, target, String::new());
        apps.add(
            Source::StartShortcut,
            "Writer",
            "Start.lnk",
            "d:/apps/WRITER.exe",
            String::new(),
        );
        apps.add(Source::Product, "Writer", target, target, String::new());
        apps.add(
            Source::CustomShortcut,
            "Writer Safe",
            "Safe.lnk",
            target,
            "--safe".into(),
        );
        apps.add(
            Source::Executable,
            "Writer",
            "E:/Writer.exe",
            "E:/Writer.exe",
            String::new(),
        );
        let items = apps.records();
        assert_eq!(items.len(), 3);
        assert!(items.contains_key("Start.lnk") && items.contains_key("Safe.lnk"));
    }

    #[test]
    fn install_folder_requires_a_unique_matching_executable() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let app = root.join("bin/MyWriter.EXE");
        std::fs::create_dir(root.join("bin")).unwrap();
        std::fs::write(root.join("unins000.exe"), "").unwrap();
        std::fs::write(root.join("MyWriter.dll"), "").unwrap();
        assert_eq!(installed_executable(root, "My Writer"), None);
        std::fs::write(&app, "").unwrap();
        assert_eq!(installed_executable(root, "My Writer"), Some(app));
        std::fs::write(root.join("MyWriter.exe"), "").unwrap();
        assert_eq!(installed_executable(root, "My Writer"), None);
    }

    #[test]
    fn shortcut_arguments_distinguish_launch_and_maintenance() {
        let mut apps = Candidates::default();
        for (target, args) in [("App.exe", "--uninstall"), ("Update.exe", "--check")] {
            apps.add(Source::StartShortcut, "App", "App.lnk", target, args.into());
        }
        assert!(apps.0.is_empty());
        apps.add(
            Source::StartShortcut,
            "App",
            "App.lnk",
            "Update.exe",
            "--processStart App.exe".into(),
        );
        assert!(apps.records().contains_key("App.lnk"));
    }

    #[test]
    fn icon_paths_are_never_parsed_as_commands() {
        assert_eq!(
            icon_executable(r#""E:\My App\app.exe",-2"#),
            Some(r"E:\My App\app.exe")
        );
        assert_eq!(icon_executable(r"D:\App\app.exe /remove"), None);
        assert_eq!(icon_executable("icons.dll,0"), None);
    }
}
