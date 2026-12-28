pub mod filters;
pub mod indexer;
pub mod ranking;
pub mod search;
pub mod title;

#[cfg(test)]
mod search_bench;

#[cfg(windows)]
pub(crate) fn local_path(path: &std::path::Path) -> bool {
    use std::path::{Component, Prefix};
    use windows::{
        core::PCWSTR,
        Win32::{
            Storage::FileSystem::GetDriveTypeW,
            System::WindowsProgramming::{DRIVE_FIXED, DRIVE_REMOVABLE},
        },
    };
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
