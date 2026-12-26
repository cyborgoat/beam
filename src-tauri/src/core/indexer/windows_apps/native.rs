use super::super::{app_extension, application_entries};
use super::{
    icon_executable, installed_executable, maintenance, Candidates, HashMap, ItemRecord, Source,
};
use crate::icons::{
    expand_windows_env,
    windows::{load_link, packaged_link_id, take_string, ComApartment},
};
use std::{
    path::{Component, Path, PathBuf, Prefix},
    ptr, thread,
    time::Duration,
};
use windows::{
    core::{Owned, PCWSTR},
    Win32::{
        Foundation::WAIT_OBJECT_0,
        Storage::FileSystem::GetDriveTypeW,
        System::{
            Registry::{
                RegNotifyChangeKeyValue, HKEY, REG_NOTIFY_CHANGE_LAST_SET, REG_NOTIFY_CHANGE_NAME,
            },
            Threading::{CreateEventW, WaitForSingleObject, INFINITE},
            WindowsProgramming::{DRIVE_FIXED, DRIVE_REMOVABLE},
        },
        UI::Shell::{
            FOLDERID_CommonPrograms, FOLDERID_Programs, SHGetKnownFolderPath, KF_FLAG_DEFAULT,
            SLGP_RAWPATH,
        },
    },
};
use winreg::{
    enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY},
    RegKey,
};

pub(crate) fn programs() -> Vec<PathBuf> {
    [
        (FOLDERID_CommonPrograms, "ProgramData"),
        (FOLDERID_Programs, "APPDATA"),
    ]
    .into_iter()
    .filter_map(|(id, variable)| {
        unsafe { SHGetKnownFolderPath(&id, KF_FLAG_DEFAULT, None) }
            .ok()
            .and_then(take_string)
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os(variable)
                    .map(|root| PathBuf::from(root).join(r"Microsoft\Windows\Start Menu\Programs"))
            })
    })
    .collect()
}

fn local_path(path: &Path) -> bool {
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else {
        return false;
    };
    let root = [letter as u16, b':' as u16, b'\\' as u16, 0];
    path.is_absolute()
        && matches!(
            unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) },
            DRIVE_FIXED | DRIVE_REMOVABLE
        )
}

fn executable(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        && local_path(path)
        && path.is_file()
}

fn shortcut(apps: &mut Candidates, name: &str, path: &str, source: Source) -> Option<()> {
    let link = load_link(path)?;
    let mut buffer = vec![0u16; 32768];
    let read = |buf: &[u16]| String::from_utf16(&buf[..buf.iter().position(|&n| n == 0)?]).ok();
    // Read the stored target without resolving a missing link or prompting the user.
    let raw = unsafe { link.GetPath(&mut buffer, ptr::null_mut(), SLGP_RAWPATH.0 as u32) }
        .ok()
        .and_then(|_| read(&buffer))
        .unwrap_or_default();
    let target = expand_windows_env(&raw);
    let target = if executable(Path::new(&target)) {
        target
    } else {
        format!("packaged:{}", packaged_link_id(path)?)
    };
    buffer.fill(0);
    unsafe { link.GetArguments(&mut buffer) }.ok()?;
    apps.add(source, name, path, &target, read(&buffer)?);
    Some(())
}

const CURRENT_VERSION: &str = r"Software\Microsoft\Windows\CurrentVersion";
const APP_PATHS: &str = "App Paths";
const INSTALLS: &str = "Uninstall";

fn registry_keys(mut visit: impl FnMut(&RegKey, &str, u32)) {
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        for view in [KEY_WOW64_64KEY, KEY_WOW64_32KEY] {
            let access = KEY_READ | view;
            if let Ok(root) = RegKey::predef(hive).open_subkey_with_flags(CURRENT_VERSION, access) {
                for name in [APP_PATHS, INSTALLS] {
                    visit(&root, name, access);
                }
            }
        }
    }
}

fn value(key: &RegKey, name: &str) -> Option<String> {
    let text = key.get_value::<String, _>(name).ok()?;
    let text = text.trim();
    (!text.is_empty()).then(|| expand_windows_env(text))
}

fn product(key: &RegKey) -> Option<(String, PathBuf)> {
    if key.get_value::<u32, _>("SystemComponent").ok() == Some(1)
        || value(key, "ParentKeyName").is_some()
    {
        return None;
    }
    let name = value(key, "DisplayName")?;
    // Never run or derive a launch target from UninstallString or ModifyPath.
    if let Some(icon) = value(key, "DisplayIcon") {
        if let Some(path) = icon_executable(&icon).map(PathBuf::from).filter(|p| {
            p.file_stem().and_then(|s| s.to_str()).is_some_and(|stem| {
                !maintenance(stem)
                    && !matches!(
                        stem.to_ascii_lowercase().as_str(),
                        "msiexec" | "rundll32" | "cmd" | "explorer" | "powershell"
                    )
            }) && executable(p)
        }) {
            return Some((name, path));
        }
    }
    let root = PathBuf::from(value(key, "InstallLocation")?.trim_matches('"'));
    if !local_path(&root) || root.parent().is_none() {
        return None;
    }
    let path = installed_executable(&root, &name)?;
    Some((name, path))
}

fn registered(apps: &mut Candidates) {
    registry_keys(|parent, section, access| {
        let Ok(root) = parent.open_subkey_with_flags(section, access) else {
            return;
        };
        for child in root.enum_keys().flatten() {
            let Ok(key) = root.open_subkey_with_flags(child, access) else {
                continue;
            };
            if section == APP_PATHS {
                let Some(raw) = value(&key, "") else { continue };
                let mut path = PathBuf::from(raw.trim_matches('"'));
                if path.extension().is_none() {
                    path.set_extension("exe");
                }
                if executable(&path) {
                    if let (Some(name), Some(path)) =
                        (path.file_stem().and_then(|s| s.to_str()), path.to_str())
                    {
                        apps.add(Source::AppPath, name, path, path, String::new());
                    }
                }
            } else if let Some((name, path)) = product(&key) {
                if let Some(path) = path.to_str() {
                    apps.add(Source::Product, &name, path, path, String::new());
                }
            }
        }
    });
}

pub(crate) fn discover(roots: &[PathBuf]) -> HashMap<String, ItemRecord> {
    let _com = ComApartment::new();
    let start = programs();
    let mut apps = Candidates::default();
    registered(&mut apps);
    for root in roots {
        let source = if start.contains(root) {
            Source::StartShortcut
        } else {
            Source::CustomShortcut
        };
        for entry in application_entries(root) {
            let path = entry.path();
            if !entry.file_type().is_file() || !app_extension(path) {
                continue;
            }
            let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let Some(path) = path.to_str() else { continue };
            if path.to_ascii_lowercase().ends_with(".lnk") {
                shortcut(&mut apps, name, path, source);
            } else {
                apps.add(Source::Executable, name, path, path, String::new());
            }
        }
    }
    apps.records()
}

// One event covers both views of both hives. Reopen the keys after each burst,
// including when the first per-user registration creates a missing subtree.
pub(crate) fn watch_registry(app: tauri::AppHandle) -> std::io::Result<()> {
    thread::Builder::new()
        .name("beam-app-registry".into())
        .spawn(move || {
            let mut changed = false;
            loop {
                let Ok(event) = (unsafe { CreateEventW(None, false, false, PCWSTR::null()) })
                else {
                    break;
                };
                let event = unsafe { Owned::new(event) };
                let mut watched = Vec::new();
                registry_keys(|parent, section, access| {
                    let (key, subtree) = match parent.open_subkey_with_flags(section, access) {
                        Ok(key) => (key, true),
                        Err(_) => {
                            let Ok(key) = parent.open_subkey_with_flags("", access) else {
                                return;
                            };
                            (key, false)
                        }
                    };
                    let mut flags = REG_NOTIFY_CHANGE_NAME;
                    if subtree {
                        flags |= REG_NOTIFY_CHANGE_LAST_SET;
                    }
                    if unsafe {
                        RegNotifyChangeKeyValue(
                            HKEY(key.raw_handle()),
                            subtree,
                            flags,
                            Some(*event),
                            true,
                        )
                    }
                    .is_ok()
                    {
                        watched.push(key);
                    }
                });
                if changed {
                    crate::index::Index::queue_app_refresh(&app);
                }
                if watched.is_empty()
                    || unsafe { WaitForSingleObject(*event, INFINITE) } != WAIT_OBJECT_0
                {
                    break;
                }
                thread::sleep(Duration::from_millis(750));
                changed = true;
            }
            eprintln!("Windows application registry notifications unavailable");
        })?;
    Ok(())
}
