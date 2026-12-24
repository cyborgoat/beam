mod core;
mod db;
mod editor_windows;
mod icons;
mod index;
mod launcher;
mod plugins;
mod preferences;
mod search_folders;
mod shortcut_capture;
mod terminal;
mod updates;
mod watch;

use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};

use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::Deserialize;
use specta::Type;
use tauri::{
    image::Image,
    menu::{IconMenuItem, IsMenuItem, Menu, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow, WindowEvent,
};
use tauri_plugin_global_shortcut::ShortcutState;
use tauri_plugin_opener::OpenerExt;
use tauri_specta::{collect_commands, Builder, ErrorHandlingMode};

use crate::{
    core::search::{in_scope, SearchFilters, SearchScope},
    db::Database,
    index::{Index, IndexStatus},
    preferences::{PreferenceState, PreferencesSection},
    watch::FileWatch,
};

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

struct NativeState {
    launcher_keep_visible: AtomicBool,
    picking_dialog: AtomicBool,
    pending_initial_show: AtomicBool,
    anchor_y: Mutex<Option<VerticalAnchor>>,
}

impl NativeState {
    fn new(show_on_launch: bool) -> Self {
        Self {
            launcher_keep_visible: AtomicBool::new(false),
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

fn should_show_on_launch<I, S>(args: I) -> bool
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

#[derive(Deserialize, Type)]
#[serde(rename_all = "snake_case")]
enum ItemAction {
    Open,
    Reveal,
    OpenInTerminal,
}

#[tauri::command]
#[specta::specta]
async fn search_query(
    app: AppHandle,
    query: String,
    scope: SearchScope,
    query_id: u32,
) -> Result<plugins::LauncherResponse, String> {
    if query.chars().count() > 256 {
        return Err("Search queries are limited to 256 characters.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let parsed = core::filters::Query::from(query.as_str());
        let filtered = parsed.filtered();
        let index = app.state::<Index>();
        let indexed = index.search(parsed, scope, query_id);
        if !index.is_current_search(query_id) {
            return plugins::LauncherResponse::empty(query_id);
        }
        let mut result = app.state::<plugins::Registry>().search(query.trim(), scope, indexed);
        if filtered {
            result.retain_explicit_commands();
        }
        if scope == SearchScope::All {
            result.limit_commands();
        }
        result.ranked()
    })
    .await
    .map_err(error_message)
}

#[tauri::command]
#[specta::specta]
fn index_status(app: AppHandle) -> IndexStatus {
    app.state::<Index>().status()
}

#[tauri::command]
#[specta::specta]
fn set_search_filters(app: AppHandle, filters: SearchFilters) -> Result<IndexStatus, String> {
    app.state::<Index>()
        .set_filters(&app, filters)
        .map_err(error_message)
}

#[tauri::command]
#[specta::specta]
fn refresh_index(app: AppHandle) {
    Index::queue_refresh(&app, false);
}

#[tauri::command]
#[specta::specta]
async fn execute_action(app: AppHandle, path: String, action: ItemAction, query: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = app.state::<Index>();
        let item = {
            let db = index.db.lock().unwrap();
            db.item(&path)
                .map_err(error_message)?
                .filter(|item| in_scope(item, &index.roots.read().unwrap()))
                .ok_or("This item is no longer indexed.")?
        };
        let item_path = PathBuf::from(&item.path);
        if !item_path.exists() {
            Index::queue_refresh(&app, false);
            return Err("This item moved or was deleted. Beam is refreshing the index.".into());
        }
        match action {
            ItemAction::Open => {
                app.opener()
                    .open_path(&path, None::<&str>)
                    .map_err(error_message)?;
                // An already successful open should still dismiss the launcher if storage fails.
                let _ = index.record_open(&path, &query);
            }
            ItemAction::Reveal => {
                app.opener()
                    .reveal_item_in_dir(&item_path)
                    .map_err(error_message)?;
            }
            ItemAction::OpenInTerminal => {
                let roots = index.roots.read().unwrap().clone();
                let directory = terminal::working_directory(&item, &roots)?;
                let preferred = app.state::<PreferenceState>().preferred_terminal();
                terminal::open(&app, preferred, directory)?;
            }
        }
        hide_launcher(&app);
        Ok(())
    })
    .await
    .map_err(error_message)?
}

fn browser_target(query: &str) -> Result<String, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("Enter text to search the web.".into());
    }
    if query.chars().count() > 256 {
        return Err("Search queries are limited to 256 characters.".into());
    }
    if let Some(url) = normalize_browser_url(query) {
        return Ok(url);
    }
    Ok(format!(
        "https://www.google.com/search?q={}",
        utf8_percent_encode(query, NON_ALPHANUMERIC)
    ))
}

fn normalize_browser_url(query: &str) -> Option<String> {
    let trimmed = query.trim();
    if trimmed.contains(char::is_whitespace) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Some(trimmed.to_owned());
    }
    if trimmed.contains("://") {
        return None;
    }
    looks_like_hostname(trimmed).then(|| format!("https://{trimmed}"))
}

fn looks_like_hostname(value: &str) -> bool {
    let host = value.split(['/', '?', '#']).next().unwrap_or(value);
    let host = host.split_once('@').map_or(host, |(_, rest)| rest);
    let host = host
        .rsplit_once(':')
        .filter(|(_, port)| !port.is_empty() && port.chars().all(|ch| ch.is_ascii_digit()))
        .map_or(host, |(name, _)| name);
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    let mut labels = host.split('.');
    let Some(first) = labels.next() else {
        return false;
    };
    let Some(tld) = labels.next() else {
        return false;
    };
    !first.is_empty()
        && tld.len() >= 2
        && tld.chars().all(|ch| ch.is_ascii_alphabetic())
        && host
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
}

pub(crate) fn hide_launcher(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = hide_window(window);
    }
}

// Recheck on the next event loop turn. Showing or moving the launcher can
// briefly lose focus, but a real click away must work even just after summon.
fn launcher_lost_focus(app: &AppHandle) {
    if !app.state::<NativeState>().hide_on_blur() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let _ = app.run_on_main_thread(move || {
            if window.state::<NativeState>().hide_on_blur() && !window.is_focused().unwrap_or(true) {
                let _ = hide_window(window);
            }
        });
    });
}

async fn open_browser(app: AppHandle, url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(&url, None::<&str>)
            .map_err(error_message)
    })
    .await
    .map_err(error_message)?
}

#[tauri::command]
#[specta::specta]
fn hide_window(window: WebviewWindow) -> Result<(), String> {
    if !window.is_visible().map_err(error_message)? {
        return Ok(());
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
fn set_launcher_keep_visible(window: WebviewWindow, keep_visible: bool) -> Result<(), String> {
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
fn resize_launcher(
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
        (696.0 + f64::from(side_width.unwrap_or(360).clamp(300, 520)))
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
fn launcher_ready(app: AppHandle) {
    trigger_initial_show(&app);
}

#[cfg(target_os = "macos")]
mod macos_panel {
    use objc2::{define_class, ClassType, MainThreadOnly};
    use objc2_app_kit::NSPanel;

    define_class!(
        #[unsafe(super(NSPanel))]
        #[thread_kind = MainThreadOnly]
        #[name = "BeamLauncherPanel"]
        pub struct BeamLauncherPanel;

        impl BeamLauncherPanel {
            #[unsafe(method(canBecomeKeyWindow))]
            fn can_become_key_window(&self) -> bool {
                true
            }

            #[unsafe(method(canBecomeMainWindow))]
            fn can_become_main_window(&self) -> bool {
                false
            }
        }
    );

    pub fn panel_class() -> &'static objc2::runtime::AnyClass {
        BeamLauncherPanel::class()
    }
}

#[cfg(target_os = "macos")]
fn configure_macos_launcher_window(window: &WebviewWindow) {
    use objc2::{runtime::AnyObject, MainThreadMarker};
    use objc2_app_kit::{
        NSPanel, NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask,
    };

    let apply = |window: &WebviewWindow| {
        if MainThreadMarker::new().is_none() {
            return;
        }
        let Ok(ptr) = window.ns_window() else {
            return;
        };
        let obj = ptr as *mut AnyObject;
        let target_class = macos_panel::panel_class();
        unsafe {
            if (*obj).class() != target_class {
                objc2::ffi::object_setClass(obj, target_class as *const _ as *const _);
            }
        }
        let panel = unsafe { &*(ptr as *const NSPanel) };
        let ns_window: &NSWindow = panel;
        let mut mask = ns_window.styleMask();
        mask.insert(NSWindowStyleMask::NonactivatingPanel);
        ns_window.setStyleMask(mask);
        // Replace rather than OR into tao's default behavior: resizable=false sets
        // FullScreenNone, which conflicts with FullScreenAuxiliary in AppKit.
        // Move only when summoned. A pinned panel belongs to its current Space
        // and should disappear with that Space during Mission Control transitions.
        ns_window.setCollectionBehavior(
            NSWindowCollectionBehavior::MoveToActiveSpace
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Transient
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
        ns_window.setLevel(NSStatusWindowLevel);
        ns_window.setHidesOnDeactivate(false);
        panel.setFloatingPanel(true);
        panel.setWorksWhenModal(true);
    };

    if MainThreadMarker::new().is_some() {
        apply(window);
    } else {
        let win = window.clone();
        let _ = window.run_on_main_thread(move || apply(&win));
    }
}

#[cfg(target_os = "macos")]
type LauncherScreen = objc2::rc::Retained<objc2_app_kit::NSScreen>;

#[cfg(target_os = "macos")]
fn launcher_screen(_window: &WebviewWindow) -> Option<LauncherScreen> {
    use objc2_app_kit::{NSEvent, NSScreen};

    let main_thread = objc2::MainThreadMarker::new()?;
    // AppKit's main screen follows keyboard focus, which can move without the mouse.
    if let Some(screen) = NSScreen::mainScreen(main_thread) {
        return Some(screen);
    }
    let mouse = NSEvent::mouseLocation();
    let screens = NSScreen::screens(main_thread);
    screens
        .iter()
        .find(|screen| {
            let frame = screen.frame();
            mouse.x >= frame.origin.x
                && mouse.x < frame.origin.x + frame.size.width
                && mouse.y >= frame.origin.y
                && mouse.y < frame.origin.y + frame.size.height
        })
        .or_else(|| screens.firstObject())
}

#[cfg(target_os = "macos")]
fn launcher_location(window: &WebviewWindow, target: Option<&LauncherScreen>) -> LauncherLocation {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSWindow;

    if MainThreadMarker::new().is_none() {
        return LauncherLocation::Here;
    }
    let Ok(ptr) = window.ns_window() else {
        return LauncherLocation::Here;
    };
    let ns_window = unsafe { &*(ptr as *const NSWindow) };
    if !ns_window.isOnActiveSpace() {
        return LauncherLocation::OtherSpace;
    }
    match (ns_window.screen(), target) {
        (Some(current), Some(target)) if current.frame() != target.frame() => {
            LauncherLocation::OtherDisplay
        }
        _ => LauncherLocation::Here,
    }
}

#[cfg(target_os = "macos")]
fn position_launcher(window: &WebviewWindow, screen: &LauncherScreen) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSWindow;
    use objc2_foundation::NSPoint;

    if MainThreadMarker::new().is_none() {
        return;
    }
    let Ok(ptr) = window.ns_window() else {
        return;
    };
    let ns_window = unsafe { &*(ptr as *const NSWindow) };

    let visible = screen.visibleFrame();
    let window_frame = ns_window.frame();
    let anchor_height = LAUNCHER_ANCHOR_LOGICAL_HEIGHT.min(visible.size.height);
    let top_y = visible.origin.y + (visible.size.height + anchor_height) / 2.0;
    let origin_x = visible.origin.x + (visible.size.width - window_frame.size.width) / 2.0;
    let origin_y = (top_y - window_frame.size.height).max(visible.origin.y);
    ns_window.setFrameOrigin(NSPoint::new(origin_x.round(), origin_y.round()));
}

#[cfg(not(target_os = "macos"))]
type LauncherScreen = tauri::Monitor;

#[cfg(any(target_os = "windows", test))]
fn is_desktop_class(class: &[u16]) -> bool {
    ["Progman", "WorkerW"]
        .iter()
        .any(|name| class.iter().copied().eq(name.encode_utf16()))
}

#[cfg(target_os = "windows")]
fn foreground_monitor(window: &WebviewWindow) -> Option<LauncherScreen> {
    use windows::Win32::{
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONULL},
        UI::WindowsAndMessaging::{
            GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow,
        },
    };

    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let foreground = GetForegroundWindow();
        // Explorer can host the desktop in a separate WorkerW spanning every
        // display. Let launcher_screen use the pointer for either desktop host.
        if foreground.is_invalid()
            || foreground == GetDesktopWindow()
            || foreground == GetShellWindow()
        {
            return None;
        }
        let mut class = [0u16; 256];
        let len = GetClassNameW(foreground, &mut class);
        if is_desktop_class(&class[..len as usize]) {
            return None;
        }
        // Keep following the focused app even if the pointer is elsewhere.
        let monitor = MonitorFromWindow(foreground, MONITOR_DEFAULTTONULL);
        if monitor.is_invalid() || !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return None;
        }
    }
    let rect = info.rcMonitor;
    window
        .monitor_from_point(
            f64::from(rect.left + rect.right) / 2.0,
            f64::from(rect.top + rect.bottom) / 2.0,
        )
        .ok()
        .flatten()
}

#[cfg(not(target_os = "macos"))]
fn launcher_screen(window: &WebviewWindow) -> Option<LauncherScreen> {
    #[cfg(target_os = "windows")]
    if let Some(monitor) = foreground_monitor(window) {
        return Some(monitor);
    }
    window
        .cursor_position()
        .ok()
        .and_then(|cursor| window.monitor_from_point(cursor.x, cursor.y).ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten())
}

#[cfg(not(target_os = "macos"))]
fn launcher_location(window: &WebviewWindow, target: Option<&LauncherScreen>) -> LauncherLocation {
    match (window.current_monitor().ok().flatten(), target) {
        (Some(current), Some(target)) if current.position() != target.position() => {
            LauncherLocation::OtherDisplay
        }
        _ => LauncherLocation::Here,
    }
}

#[cfg(not(target_os = "macos"))]
fn position_launcher(window: &WebviewWindow, monitor: &LauncherScreen) {
    let (Ok(window_size), Ok(old_scale)) = (window.outer_size(), window.scale_factor()) else {
        return;
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let anchor_height =
        ((LAUNCHER_ANCHOR_LOGICAL_HEIGHT * scale).round() as i32).min(area.size.height as i32);
    let size = window_size
        .to_logical::<f64>(old_scale)
        .to_physical::<i32>(scale);
    let x = area.position.x + ((area.size.width as i32 - size.width) / 2).max(0);
    let available = area.size.height as i32;
    let offset = ((available - anchor_height) / 2).max(12);
    let y = area.position.y + offset.min((available - size.height).max(0));
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

fn present_launcher(app: &AppHandle, window: &WebviewWindow, toggle: bool) {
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

fn setup_launcher(app: &AppHandle) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    if let Some(window) = app.get_webview_window("main") {
        configure_macos_launcher_window(&window);
    }

    let show = tray_menu_item(
        app,
        "show",
        "Open Beam",
        tauri::include_image!("icons/tray/open.png"),
    )?;
    let preferences = tray_menu_item(
        app,
        "preferences",
        "Settings…",
        tauri::include_image!("icons/tray/settings.png"),
    )?;
    let check_for_updates = tray_menu_item(
        app,
        "check_for_updates",
        "Check for Updates…",
        tauri::include_image!("icons/tray/updates.png"),
    )?;
    let about = tray_menu_item(
        app,
        "about",
        "About Beam",
        tauri::include_image!("icons/tray/about.png"),
    )?;
    let quit = tray_menu_item(
        app,
        "quit",
        "Quit Beam",
        tauri::include_image!("icons/tray/quit.png"),
    )?;
    let menu = build_tray_menu(
        app,
        &[
            &show,
            &PredefinedMenuItem::separator(app)?,
            &preferences,
            &PredefinedMenuItem::separator(app)?,
            &check_for_updates,
            &about,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    app.manage(updates::UpdateCheck::new(check_for_updates));

    let mut tray = TrayIconBuilder::new()
        .menu(&menu)
        .show_menu_on_left_click(true)
        .tooltip("Beam")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_launcher(app, false),
            "check_for_updates" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move { updates::run(&app, None).await });
            }
            "preferences" => {
                let _ = preferences::open_preferences(app.clone(), PreferencesSection::Hotkeys);
            }
            "about" => {
                let _ = preferences::open_preferences(app.clone(), PreferencesSection::About);
            }
            "quit" => app.exit(0),
            _ => {}
        });
    #[cfg(target_os = "macos")]
    {
        // Template glyph: macOS recolours from alpha to match the menu bar.
        tray = tray.icon_templated(tauri::include_image!("icons/trayTemplate@2x.png"));
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn build_tray_menu(
    app: &AppHandle,
    items: &[&dyn IsMenuItem<tauri::Wry>],
) -> tauri::Result<Menu<tauri::Wry>> {
    #[cfg(target_os = "macos")]
    if objc2::available!(macos = 27.0) {
        use std::ptr::NonNull;

        use block2::RcBlock;
        use objc2::{msg_send, MainThreadMarker};
        use objc2_app_kit::{NSMenu, NSMenuDidAddItemNotification};
        use objc2_foundation::{NSNotification, NSNotificationCenter};

        // Tauri keeps its NSMenu private. AppKit posts this notification synchronously
        // for each item appended while we build the tray menu on the main thread.
        let on_item_added = RcBlock::new(|notification: NonNull<NSNotification>| {
            if MainThreadMarker::new().is_none() {
                return;
            }
            let notification = unsafe { notification.as_ref() };
            let Some(menu) = notification
                .object()
                .and_then(|object| object.downcast::<NSMenu>().ok())
            else {
                return;
            };
            if let Some(item) = menu
                .itemArray()
                .lastObject()
                .filter(|item| item.image().is_some())
            {
                // NSMenuItemImageVisibilityVisible is 1 in the macOS 27 SDK.
                // objc2-app-kit 0.3 has no binding for this setter yet.
                let _: () = unsafe { msg_send![&*item, setPreferredImageVisibility: 1isize] };
            }
        });

        let center = NSNotificationCenter::defaultCenter();
        let observer = unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(NSMenuDidAddItemNotification),
                None,
                None,
                &on_item_added,
            )
        };
        let menu = Menu::with_items(app, items);
        unsafe { center.removeObserver((*observer).as_ref()) };
        return menu;
    }

    Menu::with_items(app, items)
}

fn tray_menu_item(
    app: &AppHandle,
    id: &str,
    title: &str,
    icon: Image<'_>,
) -> tauri::Result<IconMenuItem<tauri::Wry>> {
    let item = IconMenuItem::with_id(app, id, title, true, None, None::<&str>)?;
    item.set_icon_templated(Some(icon))?;
    Ok(item)
}

/// Bare `cargo`/`tauri dev` binaries have no `.app` bundle icon, so the Dock
/// shows a generic "exec" tile unless we assign Beam's PNG after becoming Regular.
#[cfg(target_os = "macos")]
pub(crate) fn apply_macos_app_icon(app: &AppHandle) {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let _ = app.run_on_main_thread(|| {
        let Some(main_thread) = MainThreadMarker::new() else {
            return;
        };
        let application = NSApplication::sharedApplication(main_thread);
        let data = NSData::with_bytes(include_bytes!("../icons/128x128.png"));
        if let Some(icon) = NSImage::initWithData(NSImage::alloc(), &data) {
            unsafe { application.setApplicationIconImage(Some(&icon)) };
        }
    });
}

fn error_message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::Ordering;

    use super::{browser_target, normalize_browser_url, should_show_on_launch, NativeState};

    #[test]
    fn browser_target_builds_google_search_and_normalizes_urls() {
        assert!(browser_target("").is_err());
        assert_eq!(
            browser_target("hello world").unwrap(),
            "https://www.google.com/search?q=hello%20world"
        );
        assert_eq!(
            normalize_browser_url("https://example.com/path"),
            Some("https://example.com/path".into())
        );
        assert_eq!(
            normalize_browser_url("example.com"),
            Some("https://example.com".into())
        );
        assert_eq!(normalize_browser_url("not a url"), None);
        assert_eq!(
            browser_target("github.com/x21labs/beam").unwrap(),
            "https://github.com/x21labs/beam"
        );
    }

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
            |name: &str| super::is_desktop_class(&name.encode_utf16().collect::<Vec<_>>());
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
        assert_eq!(launcher_action(true, OtherDisplay, false), ShowOnActiveScreen);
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

pub fn run() {
    let bindings = Builder::new()
        .typ::<plugins::PluginNotification>()
        .error_handling(ErrorHandlingMode::Throw)
        .commands(collect_commands![
            search_query,
            launcher::favorites,
            launcher::set_favorite,
            launcher::preview_file,
            index_status,
            set_search_filters,
            search_folders::reset_search_scope,
            search_folders::media_folders,
            search_folders::save_search_folder,
            search_folders::choose_folder,
            search_folders::remove_folder,
            preferences::preferences,
            preferences::terminal_options,
            preferences::set_preferred_terminal,
            preferences::open_preferences,
            preferences::open_about_link,
            preferences::set_appearance,
            preferences::set_search_ranking,
            preferences::clear_search_history,
            preferences::set_opacity,
            preferences::set_open_at_login,
            preferences::set_launcher_shortcut,
            preferences::set_launcher_action_shortcut,
            preferences::reset_all_shortcuts,
            preferences::set_shortcut_recording,
            preferences::complete_tutorial,
            preferences::restart_tutorial,
            updates::check_for_updates,
            refresh_index,
            execute_action,
            plugins::run_command,
            plugins::plugin_settings,
            plugins::dynamic::installed_plugin_artwork,
            plugins::dynamic::live_search_bundles,
            plugins::dynamic::live_search_action,
            plugins::dynamic::plugin_search_items,
            plugins::update_plugins,
            plugins::dynamic::plugin_load_bundle,
            plugins::dynamic::open_plugin_settings_action,
            plugins::dynamic::plugin_http,
            plugins::dynamic::plugin_cancel_http,
            plugins::dynamic::plugin_network_grant,
            plugins::dynamic::plugin_resource,
            plugins::dynamic::agent_request,
            plugins::dynamic::drafts::plugin_draft,
            plugins::dynamic::plugin_pick_color,
            plugins::dynamic::plugin_storage_get,
            plugins::dynamic::plugin_copy_temporary,
            plugins::dynamic::plugin_storage_set,
            plugins::dynamic::plugin_storage_remove,
            plugins::dynamic::plugin_notes,
            plugins::dynamic::notes_folder,
            plugins::dynamic::plugin_storage_list,
            plugins::dynamic::plugin_pick_files,
            plugins::dynamic::plugin_open_file,
            plugins::dynamic::plugin_reveal_file,
            plugins::dynamic::plugin_delete_file,
            plugins::dynamic::plugin_open_url,
            plugins::dynamic::install_plugin_from_file,
            plugins::dynamic::install_plugin_from_catalog,
            plugins::dynamic::update_plugins_from_catalog,
            plugins::dynamic::plugin_registry,
            plugins::dynamic::set_plugin_registry,
            plugins::dynamic::fetch_plugin_catalog,
            plugins::dynamic::plugin_showcase,
            plugins::dynamic::uninstall_plugin,
            editor_windows::open_plugin_tab,
            editor_windows::take_plugin_tab,
            editor_windows::finish_plugin_tab,
            editor_windows::close_plugin_window,
            plugins::dynamic::reminders::reminder_list,
            plugins::dynamic::reminders::reminder_action,
            hide_window,
            set_launcher_keep_visible,
            resize_launcher,
            launcher_ready
        ]);
    #[cfg(debug_assertions)]
    if std::env::args().any(|arg| arg == "--export-bindings") {
        bindings
            .export(
                specta_typescript::Typescript::default(),
                concat!(env!("CARGO_MANIFEST_DIR"), "/../src/bindings.ts"),
            )
            .expect("Could not export Beam’s IPC bindings");
        return;
    }

    tauri::Builder::default()
        .manage(NativeState::new(should_show_on_launch(
            std::env::args().skip(1),
        )))
        .manage(editor_windows::Windows::default())
        .register_asynchronous_uri_scheme_protocol("beam-icon", |context, request, responder| {
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(icons::response(&app, request))
            });
        })
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            show_launcher(app, false);
            for arg in argv.into_iter().skip(1) {
                if let Ok(url) = tauri::Url::parse(&arg) {
                    plugins::dynamic::handle_plugin_deep_link(app, &url);
                }
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .args(["--background"])
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed
                        && app
                            .try_state::<PreferenceState>()
                            .is_some_and(|state| state.should_toggle_launcher(app, shortcut))
                    {
                        show_launcher(app, true);
                    }
                })
                .build(),
        )
        .invoke_handler(bindings.invoke_handler())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                editor_windows::install_quit_guard(app.handle())?;
            }
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            let mut db = Database::open(&data.join("beam.sqlite"))?;
            if !db.defaults_seeded()? {
                db.replace_roots(&search_folders::defaults(app.handle()))?;
            }
            app.manage(PreferenceState::load(app.handle(), &db)?);
            let plugin_paths = plugins::dynamic::PluginPaths::from_app(app.handle())?;
            let watch_plugins_dir = plugin_paths.user_dir.clone();
            let registry = plugins::Registry::with_paths(&db, plugin_paths)?;
            plugins::dynamic::install_defaults(&registry, &mut db)?;
            app.manage(registry);
            app.manage(plugins::dynamic::Notebooks::default());
            app.manage(Index::new(db)?);
            app.manage(icons::ResultIcons::default());
            setup_launcher(app.handle())?;
            plugins::dynamic::reminders::start(app.handle());
            plugins::dynamic::history::start(app.handle());
            #[cfg(debug_assertions)]
            plugins::dynamic::listen_for_local_installs(app.handle());
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        plugins::dynamic::handle_plugin_deep_link(&handle, &url);
                    }
                });
            }
            let _ = plugins::dynamic::PluginWatch::start(app.handle(), watch_plugins_dir);
            if let Err(error) = FileWatch::start(app.handle()) {
                app.state::<Index>()
                    .set_watch_error(Some(format!("Live file indexing is unavailable: {error}")));
            }
            Index::queue_refresh(app.handle(), true);
            if app
                .try_state::<NativeState>()
                .is_some_and(|state| state.pending_initial_show.load(Ordering::Acquire))
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(INITIAL_SHOW_FALLBACK_DELAY);
                    let show = handle.clone();
                    let _ = handle.run_on_main_thread(move || trigger_initial_show(&show));
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label().starts_with(editor_windows::PREFIX) {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    editor_windows::close_requested(window);
                }
                return;
            }
            if window.label() == preferences::WINDOW_LABEL {
                if matches!(
                    event,
                    WindowEvent::Focused(false) | WindowEvent::CloseRequested { .. }
                ) {
                    if let Some(state) = window.try_state::<PreferenceState>() {
                        state.stop_recording(window.app_handle());
                    }
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                    preferences::set_settings_presence(window.app_handle(), false);
                }
                return;
            }
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    hide_launcher(window.app_handle());
                }
                WindowEvent::Focused(false) => launcher_lost_focus(window.app_handle()),
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("Could not start Beam")
        .run(|_app, _event| {
            if let tauri::RunEvent::WindowEvent {
                ref label, event: WindowEvent::Destroyed, ..
            } = _event {
                plugins::dynamic::drafts::flush(_app, Some(label));
                plugins::dynamic::history::forget_window(label);
                if label.starts_with(editor_windows::PREFIX) {
                    editor_windows::destroyed(_app, label);
                }
            }
            if let tauri::RunEvent::ExitRequested { ref api, .. } = _event {
                plugins::dynamic::drafts::flush(_app, None);
                if editor_windows::request_quit(_app) {
                    api.prevent_exit();
                }
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_launcher(_app, false);
            }
        });
}
