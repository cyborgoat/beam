use super::*;

#[tauri::command]
#[specta::specta]
pub fn plugin_copy(
    window: WebviewWindow,
    plugin_id: String,
    session: u32,
    text: String,
    temporary: bool,
) -> Result<(), String> {
    require_plugin_permission(
        &window.state::<Registry>(),
        &plugin_id,
        session,
        PluginPermission::Clipboard,
    )?;
    let token = copy_text(&window, &text, temporary)?;
    if !temporary {
        return Ok(());
    }
    // Keep only the OS ownership token. The worker can exit before the deadline.
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(30)).await;
        let _ = window.run_on_main_thread(move || platform::expire(token));
    });
    Ok(())
}

pub(super) fn copy_text(
    window: &WebviewWindow,
    text: &str,
    temporary: bool,
) -> Result<u64, String> {
    if text.is_empty() || text.contains('\0') {
        return Err("Invalid clipboard text.".into());
    }
    platform::copy(window, text, temporary).ok_or_else(|| "Could not copy to the clipboard.".into())
}

fn still_owned(token: u64, current: u64) -> bool {
    token != 0 && token == current
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;

    pub fn copy(_: &WebviewWindow, text: &str, temporary: bool) -> Option<u64> {
        let board = NSPasteboard::generalPasteboard();
        let token = board.clearContents();
        if temporary {
            board.setString_forType(
                &NSString::from_str(""),
                &NSString::from_str("org.nspasteboard.ConcealedType"),
            );
        }
        // AppKit exports this immutable string constant.
        board
            .setString_forType(&NSString::from_str(text), unsafe { NSPasteboardTypeString })
            .then_some(token as u64)
    }

    pub fn expire(token: u64) {
        let board = NSPasteboard::generalPasteboard();
        if still_owned(token, board.changeCount() as u64) {
            board.clearContents();
        }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use windows::Win32::{
        Foundation::{GlobalFree, HANDLE, HWND},
        System::{DataExchange::*, Memory::*},
    };

    struct Open;
    impl Drop for Open {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseClipboard();
            }
        }
    }

    pub fn copy(window: &WebviewWindow, text: &str, _: bool) -> Option<u64> {
        let owner = HWND(window.hwnd().ok()?.0);
        let data: Vec<u16> = text.encode_utf16().chain([0]).collect();
        // CF_UNICODETEXT requires a movable, NUL-terminated allocation. Windows
        // assumes ownership only after a successful SetClipboardData.
        unsafe {
            OpenClipboard(Some(owner)).ok()?;
            let _guard = Open;
            let memory = GlobalAlloc(GMEM_MOVEABLE, data.len() * 2).ok()?;
            let dest = GlobalLock(memory).cast::<u16>();
            if dest.is_null() {
                let _ = GlobalFree(Some(memory));
                return None;
            }
            dest.copy_from_nonoverlapping(data.as_ptr(), data.len());
            let _ = GlobalUnlock(memory);
            if EmptyClipboard().is_err() || SetClipboardData(13, Some(HANDLE(memory.0))).is_err() {
                let _ = GlobalFree(Some(memory));
                return None;
            }
            Some(GetClipboardSequenceNumber() as u64)
        }
    }

    pub fn expire(token: u64) {
        // Hold the clipboard open through both the ownership check and clear.
        unsafe {
            if OpenClipboard(None).is_err() {
                return;
            }
            let _guard = Open;
            if still_owned(token, GetClipboardSequenceNumber() as u64) {
                let _ = EmptyClipboard();
            }
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    use super::*;
    pub fn copy(_: &WebviewWindow, _: &str, _: bool) -> Option<u64> {
        None
    }
    pub fn expire(_: u64) {}
}

#[test]
fn clipboard_expiry_checks_ownership() {
    assert!(still_owned(17, 17));
    assert!(!still_owned(17, 18));
    assert!(!still_owned(0, 0));
}
