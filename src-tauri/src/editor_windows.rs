//! A launcher can transfer one document at a time. Only the destination
//! WebView can claim it, and the launcher keeps its worker until commit.
#[cfg(target_os = "macos")]
use crate::preferences;
use crate::{
    error_message,
    plugins::dynamic::{plugin_load_bundle, PluginWindowSpec, AI_ID},
};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::{
    fs,
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::oneshot;

pub const PREFIX: &str = "editor-";

#[derive(Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct TabTransfer {
    token: u32,
    plugin_id: String,
    command_id: String,
    revision: u32,
    payload: String,
}

struct Pending {
    label: String,
    token: u32,
    transfer: Option<TabTransfer>,
    reply: oneshot::Sender<Result<(), String>>,
}

#[derive(Default)]
pub struct Windows {
    next: AtomicU32,
    pending: Mutex<Option<Pending>>,
    shutdown: Mutex<Shutdown>,
}

#[derive(Default)]
enum Shutdown {
    #[default]
    Idle,
    Quit,
    Reset(oneshot::Sender<()>),
    Restart,
}

#[derive(Serialize, Deserialize)]
struct Bounds {
    x: i32,
    y: i32,
    width: f64,
    height: f64,
}

fn bounds_path(window: &WebviewWindow) -> Option<std::path::PathBuf> {
    Some(
        window
            .path()
            .app_data_dir()
            .ok()?
            .join(format!("{}.json", window.label())),
    )
}

fn remember(window: &WebviewWindow) {
    if window.is_maximized().unwrap_or(true)
        || window.is_minimized().unwrap_or(true)
        || window.is_fullscreen().unwrap_or(true)
    {
        return;
    }
    if let (Some(path), Ok(pos), Ok(size), Ok(scale)) = (
        bounds_path(window),
        window.outer_position(),
        window.inner_size(),
        window.scale_factor(),
    ) {
        let size = size.to_logical::<f64>(scale);
        let bounds = Bounds {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };
        if let Ok(data) = serde_json::to_vec(&bounds) {
            let _ = fs::write(path, data);
        }
    }
}

fn restore(window: &WebviewWindow, spec: &PluginWindowSpec) -> Option<()> {
    let b: Bounds = serde_json::from_slice(&fs::read(bounds_path(window)?).ok()?).ok()?;
    let monitor = window
        .available_monitors()
        .ok()?
        .into_iter()
        .find(|m| {
            let area = m.work_area();
            let x = b.x as i64 - area.position.x as i64;
            let y = b.y as i64 - area.position.y as i64;
            x >= 0 && x < area.size.width as i64 && y >= 0 && y < area.size.height as i64
        })
        .or_else(|| window.current_monitor().ok().flatten())?;
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let width = b
        .width
        .max(spec.min_width as f64)
        .min(area.size.width as f64 / scale);
    let height = b
        .height
        .max(spec.min_height as f64)
        .min(area.size.height.saturating_sub(48) as f64 / scale);
    let x = b.x.clamp(
        area.position.x,
        area.position.x + area.size.width.saturating_sub((width * scale) as u32) as i32,
    );
    let y = b.y.clamp(
        area.position.y,
        area.position.y
            + area
                .size
                .height
                .saturating_sub((height * scale) as u32 + 48) as i32,
    );
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .ok()?;
    window.set_size(tauri::LogicalSize::new(width, height)).ok()
}

fn update_presence(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    preferences::set_settings_presence(
        app,
        app.get_webview_window(preferences::WINDOW_LABEL)
            .is_some_and(|w| w.is_visible().unwrap_or(false)),
    );
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

#[cfg(target_os = "macos")]
pub fn has_editor(app: &AppHandle) -> bool {
    app.webview_windows().keys().any(|k| k.starts_with(PREFIX))
}

#[tauri::command]
#[specta::specta]
pub async fn open_plugin_tab(
    window: WebviewWindow,
    plugin_id: String,
    command_id: String,
    revision: u32,
    payload: String,
    only_existing: bool,
) -> Result<bool, String> {
    // A detached plugin editor can transfer its host-owned side chat only.
    let launcher = window.label() == "main";
    let side_chat = window.label().starts_with(PREFIX)
        && plugin_id == AI_ID
        && command_id == "chat"
        && !only_existing;
    if (!launcher && !side_chat) || payload.len() > 4 * 1024 * 1024 {
        return Err("Invalid or oversized tab transfer.".into());
    }
    open_tab(
        window.app_handle(),
        plugin_id,
        command_id,
        revision,
        payload,
        only_existing,
        launcher,
    )
    .await
}

// Direct panel commands enter here without loading a worker in the launcher.
pub(crate) async fn open_tab(
    app: &AppHandle,
    plugin_id: String,
    command_id: String,
    revision: u32,
    payload: String,
    only_existing: bool,
    hide_launcher: bool,
) -> Result<bool, String> {
    let label = format!("{PREFIX}{plugin_id}");
    let existing = app.get_webview_window(&label);
    if only_existing && existing.is_none() {
        return Ok(false);
    }
    let bundle = plugin_load_bundle(app.clone(), plugin_id.clone(), command_id.clone())?;
    let p = bundle
        .presentation
        .ok_or("This plugin does not support windows.")?;
    if bundle.revision != revision {
        return Err("Plugin changed during transfer.".into());
    }
    let state = app.state::<Windows>();
    let token = state.next.fetch_add(1, Ordering::Relaxed);
    let (reply, rx) = oneshot::channel();
    let transfer = TabTransfer {
        token,
        plugin_id,
        command_id,
        revision,
        payload,
    };
    {
        let mut slot = state.pending.lock().unwrap();
        if slot.is_some() || !matches!(*state.shutdown.lock().unwrap(), Shutdown::Idle) {
            return Err("Another window operation is in progress.".into());
        }
        *slot = Some(Pending {
            label: label.clone(),
            token,
            transfer: Some(transfer),
            reply,
        });
    }
    let fresh = existing.is_none();
    let destination = if let Some(w) = existing {
        Ok(w)
    } else {
        let spec = p.window;
        WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::default())
            .disable_drag_drop_handler() // Let the webview deliver user-selected File objects to chat.
            .title(bundle.name)
            .visible(false)
            .focused(false)
            .resizable(true)
            .inner_size(spec.width as f64, spec.height as f64)
            .min_inner_size(spec.min_width as f64, spec.min_height as f64)
            .center()
            .build()
            .inspect(|w| {
                restore(w, &spec);
            })
    };
    let result = match &destination {
        Err(e) => Err(error_message(e)),
        Ok(w) => {
            // A new WebView also polls once after registering its listener.
            let _ = w.emit_to(&label, "beam://tab-ready", ());
            match tokio::time::timeout(Duration::from_secs(40), rx).await {
                Ok(Ok(result)) => result,
                _ => Err("The editor did not finish opening. Your draft is still here.".into()),
            }
        }
    };
    let mut slot = state.pending.lock().unwrap();
    if slot.as_ref().is_some_and(|p| p.token == token) {
        slot.take();
    }
    drop(slot);
    if result.is_err() && fresh {
        if let Ok(w) = destination {
            let _ = w.destroy();
        }
    }
    if result.is_ok() && hide_launcher {
        crate::hide_launcher(app);
    }
    result.map(|_| true)
}

#[tauri::command]
#[specta::specta]
pub fn take_plugin_tab(window: WebviewWindow) -> Option<TabTransfer> {
    window
        .state::<Windows>()
        .pending
        .lock()
        .unwrap()
        .as_mut()
        .filter(|p| p.label == window.label())
        .and_then(|p| p.transfer.take())
}

#[tauri::command]
#[specta::specta]
pub fn finish_plugin_tab(
    window: WebviewWindow,
    token: u32,
    error: Option<String>,
) -> Result<(), String> {
    let state = window.state::<Windows>();
    let pending = {
        let mut slot = state.pending.lock().unwrap();
        if !slot
            .as_ref()
            .is_some_and(|p| p.label == window.label() && p.token == token && p.transfer.is_none())
        {
            return Err("Transfer expired.".into());
        }
        slot.take().unwrap()
    };
    let result = if let Some(reason) = error {
        Err(reason)
    } else {
        update_presence(window.app_handle());
        window
            .unminimize()
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .map_err(error_message)
    };
    pending
        .reply
        .send(result.clone())
        .map_err(|_| "Transfer expired.")?;
    result
}

#[tauri::command]
#[specta::specta]
pub fn close_plugin_window(window: WebviewWindow, cancel: bool) -> Result<(), String> {
    if !window.label().starts_with(PREFIX) {
        return Err("Not an editor window.".into());
    }
    if cancel {
        window.state::<Windows>().cancel_close();
        return Ok(());
    }
    remember(&window);
    window.destroy().map_err(error_message)
}

fn ask_close(app: &AppHandle) -> bool {
    if let Some((label, w)) = app
        .webview_windows()
        .into_iter()
        .find(|(label, _)| label.starts_with(PREFIX))
    {
        let _ = w.unminimize();
        let _ = w.set_focus();
        if w.emit_to(label, "beam://editor-close", false).is_err() {
            app.state::<Windows>().cancel_close();
        }
        return true;
    }
    false
}

pub fn request_quit(app: &AppHandle) -> bool {
    let state = app.state::<Windows>();
    let mut shutdown = state.shutdown.lock().unwrap();
    match *shutdown {
        Shutdown::Reset(_) => return true,
        Shutdown::Restart => return false,
        _ => *shutdown = Shutdown::Quit,
    }
    drop(shutdown);
    ask_close(app)
}

// Use the normal save/discard prompts, but resume the Settings request instead
// of exiting when the last editor closes. No reset is queued while waiting.
pub async fn close_for_reset(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Windows>();
    let (done, wait) = oneshot::channel();
    {
        let transfer = state.pending.lock().unwrap();
        let mut shutdown = state.shutdown.lock().unwrap();
        if transfer.is_some() || !matches!(*shutdown, Shutdown::Idle) {
            return Err("Wait for the current window operation to finish and try again.".into());
        }
        *shutdown = Shutdown::Reset(done);
    }
    if !ask_close(app) {
        state.editors_closed();
    }
    wait.await
        .map_err(|_| "Reset cancelled. No reset was scheduled.".to_owned())
}

impl Windows {
    // Return true only for an ordinary Quit.
    fn editors_closed(&self) -> bool {
        let mut shutdown = self.shutdown.lock().unwrap();
        match std::mem::take(&mut *shutdown) {
            Shutdown::Quit => return true,
            Shutdown::Reset(done) => {
                if done.send(()).is_ok() {
                    *shutdown = Shutdown::Restart;
                }
            }
            Shutdown::Restart => *shutdown = Shutdown::Restart,
            Shutdown::Idle => {}
        }
        false
    }

    // Dropping the waiting sender cancels the reset before it is recorded.
    // Once every editor has closed, only a scheduling failure can cancel it.
    fn cancel_close(&self) {
        let mut shutdown = self.shutdown.lock().unwrap();
        if !matches!(*shutdown, Shutdown::Restart) {
            *shutdown = Shutdown::Idle;
        }
    }

    pub fn cancel_restart(&self) {
        *self.shutdown.lock().unwrap() = Shutdown::Idle;
    }
}

// AppKit handles the default Close menu shortcut before the WebView sees it.
pub fn close_requested(window: &tauri::Window) {
    #[cfg(target_os = "macos")]
    let tab_only = objc2::MainThreadMarker::new()
        .and_then(|mtm| objc2_app_kit::NSApplication::sharedApplication(mtm).currentEvent())
        .is_some_and(|e| e.r#type() == objc2_app_kit::NSEventType::KeyDown);
    #[cfg(not(target_os = "macos"))]
    let tab_only = false;
    let _ = window.emit_to(window.label(), "beam://editor-close", tab_only);
}

// RunEvent fires after Tauri removes the destroyed window from its registry.
pub fn destroyed(app: &AppHandle, label: &str) {
    let state = app.state::<Windows>();
    {
        let mut slot = state.pending.lock().unwrap();
        if slot.as_ref().is_some_and(|p| p.label == label) {
            slot.take();
        }
    }
    update_presence(app);
    let closing = matches!(
        *state.shutdown.lock().unwrap(),
        Shutdown::Quit | Shutdown::Reset(_)
    );
    if closing && !ask_close(app) && state.editors_closed() {
        app.exit(0);
    }
}

// The Dock and default Quit menu send -terminate: directly to AppKit.
// Tao's applicationWillTerminate callback is too late to veto that request.
#[cfg(target_os = "macos")]
pub fn install_quit_guard(app: &AppHandle) -> Result<(), &'static str> {
    use objc2::{
        runtime::{AnyClass, AnyObject, Imp, Sel},
        sel, MainThreadMarker,
    };
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply as Reply};
    use std::sync::OnceLock;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: &NSApplication) -> Reply {
        if APP.get().is_some_and(request_quit) {
            Reply::TerminateCancel
        } else {
            Reply::TerminateNow
        }
    }

    let mtm = MainThreadMarker::new().ok_or("Expected the main thread.")?;
    let application = NSApplication::sharedApplication(mtm);
    let delegate = application
        .delegate()
        .ok_or("Missing application delegate.")?;
    let object: &AnyObject = (*delegate).as_ref();
    let class = object.class();
    let selector = sel!(applicationShouldTerminate:);
    let _ = APP.set(app.clone());
    // SAFETY: NSApplicationDelegate declares this callback as NSUInteger with
    // an object receiver, selector and NSApplication argument on 64-bit macOS.
    // Only add the missing method to Tao's own delegate. Never replace a handler.
    let installed = unsafe {
        let callback: extern "C-unwind" fn(&AnyObject, Sel, &NSApplication) -> Reply =
            should_terminate;
        objc2::ffi::class_addMethod(
            class as *const AnyClass as *mut AnyClass,
            selector,
            std::mem::transmute::<_, Imp>(callback),
            c"Q@:@".as_ptr(),
        )
    };
    if !installed.as_bool() {
        return Err("Could not install the editor quit guard.");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closing_editors_only_completes_an_active_reset() {
        let windows = Windows::default();
        let (sender, mut waiting) = oneshot::channel();
        *windows.shutdown.lock().unwrap() = Shutdown::Reset(sender);
        windows.cancel_close();
        assert!(matches!(
            waiting.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        ));
        assert!(!windows.editors_closed());
        let (sender, mut waiting) = oneshot::channel();
        *windows.shutdown.lock().unwrap() = Shutdown::Reset(sender);
        assert!(!windows.editors_closed());
        assert!(waiting.try_recv().is_ok());
        windows.cancel_close();
        assert!(matches!(
            *windows.shutdown.lock().unwrap(),
            Shutdown::Restart
        ));
        windows.cancel_restart();
        assert!(!windows.editors_closed());
        *windows.shutdown.lock().unwrap() = Shutdown::Quit;
        assert!(windows.editors_closed());
    }
}
