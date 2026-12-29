mod display;
use crate::{error_message, preferences::PreferenceState};
#[cfg(target_os = "macos")]
use display::configure_macos_launcher_window;
pub(crate) use display::launcher_screen;
use display::{launcher_location, position_launcher};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow};

const INITIAL_SHOW_FALLBACK_DELAY: Duration = Duration::from_millis(1500);
const LAUNCHER_ANCHOR_LOGICAL_HEIGHT: f64 = 472.0;

#[derive(Debug, PartialEq)]
enum LauncherAction {
    Hide,
    Refocus,
    ShowOnActiveScreen,
}

#[derive(PartialEq)]
enum LauncherLocation {
    Here,
    OtherDisplay,
    #[cfg(target_os = "macos")]
    OtherSpace,
}

// Only remember an offset while a tall view is pushed up to fit the display.
struct VerticalAnchor {
    preferred: i32,
    placed: i32,
}

pub(crate) struct NativeState {
    launcher_keep_visible: AtomicBool,
    confirm_hide: AtomicBool,
    picking_dialog: AtomicBool,
    pending_initial_show: AtomicBool,
    anchor_y: Mutex<Option<VerticalAnchor>>,
}

impl NativeState {
    pub(crate) fn new(show_on_launch: bool) -> Self {
        Self {
            launcher_keep_visible: AtomicBool::new(false),
            confirm_hide: AtomicBool::new(false),
            picking_dialog: AtomicBool::new(false),
            pending_initial_show: AtomicBool::new(show_on_launch),
            anchor_y: Mutex::new(None),
        }
    }

    fn reset_anchor_y(&self) {
        if let Ok(mut anchor) = self.anchor_y.lock() {
            *anchor = None;
        }
    }

    fn resize_y(&self, current: i32, top: i32, bottom: i32) -> i32 {
        let Ok(mut anchor) = self.anchor_y.lock() else {
            return current.clamp(top, bottom);
        };
        // Dragging changes the window position independently of content resizing.
        let preferred = anchor
            .as_ref()
            .filter(|last| last.placed == current)
            .map_or(current, |last| last.preferred);
        let placed = preferred.clamp(top, bottom);
        *anchor = (preferred != placed).then_some(VerticalAnchor { preferred, placed });
        placed
    }

    fn hide_on_blur(&self) -> bool {
        !self.launcher_keep_visible.load(Ordering::Acquire)
            && !self.picking_dialog.load(Ordering::Acquire)
    }
}

fn launcher_action(
    visible: bool,
    location: LauncherLocation,
    toggle_focused: bool,
) -> LauncherAction {
    // A pinned panel can still report focus while macOS is changing Spaces.
    #[cfg(target_os = "macos")]
    if location == LauncherLocation::OtherSpace {
        return LauncherAction::ShowOnActiveScreen;
    }
    if visible && toggle_focused {
        LauncherAction::Hide
    } else if visible && location == LauncherLocation::Here {
        LauncherAction::Refocus
    } else {
        LauncherAction::ShowOnActiveScreen
    }
}

pub(crate) fn should_show_on_launch<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    !args
        .into_iter()
        .any(|arg| matches!(arg.as_ref(), "--background" | "--hidden"))
}

pub(crate) struct DialogGuard {
    app: AppHandle,
}

impl Drop for DialogGuard {
    fn drop(&mut self) {
        if let Some(state) = self.app.try_state::<NativeState>() {
            state.picking_dialog.store(false, Ordering::Release);
        }
    }
}

pub(crate) fn acquire_dialog_guard(app: &AppHandle) -> Option<DialogGuard> {
    let state = app.try_state::<NativeState>()?;
    if state.picking_dialog.swap(true, Ordering::AcqRel) {
        return None;
    }
    Some(DialogGuard { app: app.clone() })
}

// Call on the main thread, including when restoring focus after a picker.
pub(crate) fn focus_launcher(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        if let Ok(ptr) = window.ns_window() {
            let ns_window = unsafe { &*(ptr as *const objc2_app_kit::NSWindow) };
            // Non-activating NSPanel can become key and appear directly over
            // other Spaces and full-screen apps without activating the app or
            // forcing macOS to switch Spaces.
            ns_window.orderFrontRegardless();
            ns_window.makeKeyAndOrderFront(None);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub(crate) fn hide_launcher(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = hide_window(window);
    }
}

// Recheck on the next event loop turn. Showing or moving the launcher can
// briefly lose focus, but a real click away must work even just after summon.
pub(crate) fn launcher_lost_focus(app: &AppHandle) {
    if !app.state::<NativeState>().hide_on_blur() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let _ = app.run_on_main_thread(move || {
            if window.state::<NativeState>().hide_on_blur() && !window.is_focused().unwrap_or(true)
            {
                let _ = hide_window(window);
            }
        });
    });
}

#[tauri::command]
#[specta::specta]
pub(crate) fn hide_window(window: WebviewWindow) -> Result<(), String> {
    if !window.is_visible().map_err(error_message)? {
        return Ok(());
    }
    // Blur, the global shortcut and the close button must all wait for the editor.
    if window.label() == "main"
        && window
            .state::<NativeState>()
            .confirm_hide
            .load(Ordering::Acquire)
    {
        return window
            .emit_to("main", "launcher://hide-requested", ())
            .map_err(error_message);
    }
    window.hide().map_err(error_message)?;
    if window.label() == "main" {
        window.state::<NativeState>().reset_anchor_y();
        let _ = window.emit("launcher://hidden", ());
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub(crate) fn set_launcher_leave_guard(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the launcher can guard its own edits.".into());
    }
    window
        .state::<NativeState>()
        .confirm_hide
        .store(enabled, Ordering::Release);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub(crate) fn set_launcher_keep_visible(
    window: WebviewWindow,
    keep_visible: bool,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the launcher can change its visibility preference.".into());
    }
    let state = window.state::<NativeState>();
    let was_pinned = state
        .launcher_keep_visible
        .swap(keep_visible, Ordering::AcqRel);
    // A pinned plugin may be disabled from Settings while Beam is in the background.
    if was_pinned && !keep_visible {
        launcher_lost_focus(window.app_handle());
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub(crate) fn resize_launcher(
    window: WebviewWindow,
    height: u32,
    side_chat: bool,
    side_width: Option<u32>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the launcher can be resized.".into());
    }
    let scale = window.scale_factor().map_err(error_message)?;
    let size = window
        .inner_size()
        .map_err(error_message)?
        .to_logical::<f64>(scale);
    // Allow an 820px plugin panel plus the launcher's 52px shadow padding.
    let height = f64::from(height.clamp(96, 820 + 52));
    let monitor = window.current_monitor().map_err(error_message)?;
    let width = if side_chat
        && monitor
            .as_ref()
            .is_some_and(|m| f64::from(m.work_area().size.width) >= 996.0 * scale)
    {
        (696.0 + f64::from(side_width.unwrap_or(320).clamp(300, 520)))
            .min((f64::from(monitor.as_ref().unwrap().work_area().size.width) / scale).floor())
    } else {
        696.0
    };
    if (size.height - height).abs() < 1.0 && (size.width - width).abs() < 1.0 {
        return Ok(());
    }

    let position = window.outer_position().map_err(error_message)?;
    let mut target_x = position.x + ((size.width - width) * scale / 2.0).round() as i32;
    let target_y = if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let space = area
            .size
            .width
            .saturating_sub((width * scale).round() as u32);
        target_x = target_x.clamp(area.position.x, area.position.x + space as i32);
        let top = area.position.y;
        let bottom = top + area.size.height as i32 - (height * scale).round() as i32 - 12;
        window
            .state::<NativeState>()
            .resize_y(position.y, top, bottom.max(top))
    } else {
        position.y
    };

    window
        .set_size(LogicalSize::new(width, height))
        .map_err(error_message)?;
    // Keep the search field in place as content below it expands or collapses,
    // nudging upward only if a downward dropdown would overflow the screen bottom.
    window
        .set_position(PhysicalPosition::new(target_x, target_y))
        .map_err(error_message)
}

fn trigger_initial_show(app: &AppHandle) {
    if app
        .try_state::<NativeState>()
        .is_some_and(|state| state.pending_initial_show.swap(false, Ordering::AcqRel))
    {
        show_launcher(app, false);
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) fn launcher_ready(app: AppHandle) {
    trigger_initial_show(&app);
}

fn present_launcher(app: &AppHandle, window: &WebviewWindow, toggle: bool) {
    if toggle {
        if let Some(active) = app.get_webview_window("capture") {
            let _ = active.set_focus();
            return;
        }
    }
    // Resolve once before showing or focusing Beam can change the active window.
    let target = launcher_screen(window);
    let location = launcher_location(window, target.as_ref());

    let state = app.state::<NativeState>();
    let action = launcher_action(
        window.is_visible().unwrap_or(false),
        location,
        toggle && window.is_focused().unwrap_or(false),
    );
    if action == LauncherAction::Hide {
        hide_launcher(app);
        return;
    }
    #[cfg(target_os = "macos")]
    configure_macos_launcher_window(window);
    // Keep the current session in place when it is already on the target display.
    if action == LauncherAction::ShowOnActiveScreen {
        state.reset_anchor_y();
        if let Some(screen) = target.as_ref() {
            position_launcher(window, screen);
        }
    }
    focus_launcher(window);
    let _ = window.emit("launcher://summoned", ());
}

pub(crate) fn show_launcher(app: &AppHandle, toggle: bool) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if app
        .try_state::<NativeState>()
        .is_some_and(|state| state.picking_dialog.load(Ordering::Acquire))
        || app
            .try_state::<PreferenceState>()
            .is_some_and(|state| state.is_recording())
    {
        return;
    }
    let app_handle = app.clone();
    let _ = app.run_on_main_thread(move || present_launcher(&app_handle, &window, toggle));
}

pub(crate) fn setup(app: &AppHandle, reset: bool) {
    if reset {
        app.state::<NativeState>()
            .pending_initial_show
            .store(true, Ordering::Release);
    }
    #[cfg(target_os = "macos")]
    if let Some(window) = app.get_webview_window("main") {
        configure_macos_launcher_window(&window);
    }

    if app
        .state::<NativeState>()
        .pending_initial_show
        .load(Ordering::Acquire)
    {
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(INITIAL_SHOW_FALLBACK_DELAY);
            let show = handle.clone();
            let _ = handle.run_on_main_thread(move || trigger_initial_show(&show));
        });
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::Ordering;

    use super::{should_show_on_launch, NativeState};

    #[test]
    fn resizing_respects_a_drag_but_restores_temporary_screen_edge_adjustments() {
        let state = NativeState::new(false);
        assert_eq!(state.resize_y(400, 0, 300), 300);
        assert_eq!(state.resize_y(300, 0, 600), 400);
        assert_eq!(state.resize_y(400, 0, 300), 300);
        assert_eq!(state.resize_y(170, 0, 600), 170);
        assert_eq!(state.resize_y(-220, -900, -300), -300);
        state.reset_anchor_y();
        assert_eq!(state.resize_y(-300, -900, -100), -300);
    }

    #[test]
    fn only_pinned_launchers_and_native_dialogs_suppress_blur() {
        let state = NativeState::new(false);
        assert!(state.hide_on_blur());
        state.launcher_keep_visible.store(true, Ordering::Release);
        assert!(!state.hide_on_blur());
        state.picking_dialog.store(true, Ordering::Release);
        state.launcher_keep_visible.store(false, Ordering::Release);
        assert!(!state.hide_on_blur());
        state.picking_dialog.store(false, Ordering::Release);
        assert!(state.hide_on_blur());
    }

    #[test]
    fn windows_desktop_hosts_use_pointer_fallback_but_app_windows_keep_focus() {
        let desktop =
            |name: &str| super::display::is_desktop_class(&name.encode_utf16().collect::<Vec<_>>());
        assert!(desktop("Progman"));
        assert!(desktop("WorkerW"));
        assert!(!desktop("CabinetWClass")); // File Explorer
        assert!(!desktop("Chrome_WidgetWin_1"));
        assert!(!desktop(""));
    }

    #[test]
    fn shortcut_toggles_focus_and_moves_visible_sessions_to_the_active_display() {
        use super::{
            launcher_action,
            LauncherAction::{Hide, Refocus, ShowOnActiveScreen},
            LauncherLocation::{Here, OtherDisplay},
        };

        assert_eq!(launcher_action(true, Here, false), Refocus);
        assert_eq!(launcher_action(true, Here, true), Hide);
        assert_eq!(launcher_action(true, OtherDisplay, true), Hide);
        assert_eq!(launcher_action(false, Here, false), ShowOnActiveScreen);
        assert_eq!(
            launcher_action(true, OtherDisplay, false),
            ShowOnActiveScreen
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn summon_brings_a_pinned_panel_from_another_space_even_with_stale_focus() {
        use super::{
            launcher_action, LauncherAction::ShowOnActiveScreen, LauncherLocation::OtherSpace,
        };

        assert_eq!(launcher_action(true, OtherSpace, false), ShowOnActiveScreen);
        assert_eq!(launcher_action(true, OtherSpace, true), ShowOnActiveScreen);
    }

    #[test]
    fn launch_visibility_respects_background_flags() {
        assert!(should_show_on_launch(["--verbose"]));
        assert!(!should_show_on_launch(["--background"]));
        assert!(!should_show_on_launch(["--hidden"]));
    }
}
