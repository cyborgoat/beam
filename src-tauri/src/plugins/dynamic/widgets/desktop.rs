use super::*;
use tauri::{PhysicalPosition, WebviewWindowBuilder};

mod groups;
mod layout;
mod menu;
mod snap;

pub use menu::*;

const MEDIUM: (f64, f64) = (324., 258.);
const SMALL: (f64, f64) = (266., 178.);
const BAR_HEIGHT: f64 = 38.;
static SYNC: Mutex<()> = Mutex::new(());

fn expanded_size(small: bool) -> (f64, f64) {
    if small {
        SMALL
    } else {
        MEDIUM
    }
}

fn widget_size(small: bool, collapsed: bool) -> (f64, f64) {
    let (width, height) = expanded_size(small);
    (width, if collapsed { BAR_HEIGHT } else { height })
}

// These windows aren't user-resizable. The native size owns the temporary
// state so a newly opened window always uses the saved card size.
fn collapsed(window: &WebviewWindow) -> tauri::Result<bool> {
    let height = window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?)
        .height;
    Ok(height < (BAR_HEIGHT + SMALL.1) / 2.)
}

pub struct TrayItem(pub tauri::menu::MenuItem<tauri::Wry>);

pub(crate) fn notify(app: &AppHandle) {
    let hidden = HIDDEN.load(Ordering::Relaxed);
    if let Some(item) = app.try_state::<TrayItem>() {
        let _ = item.0.set_text(if hidden {
            crate::i18n::tr("Show Widgets")
        } else {
            crate::i18n::tr("Hide Widgets")
        });
    }
    let _ = app.emit("beam://widgets-changed", ());
}

pub fn toggle(app: &AppHandle) {
    HIDDEN.fetch_xor(true, Ordering::Relaxed);
    notify(app);
    sync(app);
}

#[tauri::command]
#[specta::specta]
pub fn toggle_widgets(window: WebviewWindow) -> Result<(), String> {
    if window.label() != crate::preferences::WINDOW_LABEL {
        return Err("Open Settings to manage widgets.".into());
    }
    toggle(window.app_handle());
    Ok(())
}

// Never wait on a UI operation while holding the index or registry locks.
pub fn sync(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = reconcile(&handle, None) {
            eprintln!("Desktop widget error: {error}");
        }
    });
}

pub(super) fn reconcile(
    app: &AppHandle,
    change: Option<(&str, PlacementEffect)>,
) -> Result<(), String> {
    let changed = change.map(|(label, _)| label);
    let mut pending = None;
    let _guard = SYNC.lock().unwrap();
    let mut placements = saved(&app.state::<Index>().db.lock().unwrap()).map_err(error_message)?;
    {
        let registry = app.state::<Registry>();
        let config = registry.config.read().unwrap();
        placements.retain(|p| provider(&config, p).is_some());
    }
    let hidden = HIDDEN.load(Ordering::Relaxed);
    for (label, window) in app.webview_windows() {
        if label.starts_with(PREFIX)
            && (hidden || !placements.iter().any(|p| !p.hidden && p.label() == label))
        {
            window.destroy().map_err(error_message)?;
        }
    }
    if hidden {
        return Ok(());
    }
    // Change the whole layer without disturbing scroll positions or layout.
    if let Some((label, PlacementEffect::Layer)) = change {
        let group = groups::read(&app.state::<Index>().db.lock().unwrap())
            .map_err(error_message)?
            .into_iter()
            .find(|g| g.contains(label));
        let mut missing = false;
        for p in placements.iter().filter(|p| {
            !p.hidden
                && (p.label() == label || group.as_ref().is_some_and(|g| g.contains(&p.label())))
        }) {
            let id = p.label();
            if let Some(window) = app.get_webview_window(&id) {
                present(&window, p.pinned).map_err(error_message)?;
                window
                    .emit_to(&id, "beam://widget-pinned", p.pinned)
                    .map_err(error_message)?;
            } else {
                missing = true;
            }
        }
        if !missing {
            return Ok(());
        }
    }
    for (slot, p) in placements.iter().enumerate().filter(|(_, p)| !p.hidden) {
        let label = p.label();
        let (width, height) = expanded_size(p.small);
        let window = match app.get_webview_window(&label) {
            // Editing a sibling must not rerun a worker or dismiss its confirmation.
            Some(_) if changed.is_some_and(|target| target != label) => continue,
            Some(w) => {
                let (width, height) = widget_size(p.small, collapsed(&w).map_err(error_message)?);
                w.set_size(tauri::LogicalSize::new(width, height))
                    .map_err(error_message)?;
                w
            }
            None => WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::default())
                .title("Beam Widget")
                .on_menu_event(menu::selected)
                .visible(false)
                .focused(false)
                .focusable(false)
                .accept_first_mouse(true)
                .decorations(false)
                .shadow(false)
                .transparent(true)
                .resizable(false)
                .skip_taskbar(true)
                .inner_size(width, height)
                .disable_drag_drop_handler()
                .build()
                .map_err(error_message)?,
        };
        position(&window, p, slot).map_err(error_message)?;
        if change == Some((label.as_str(), PlacementEffect::Enable)) {
            // Choose the final position before the first paint to avoid a jump.
            pending = Some((window, p.pinned));
        } else {
            show(&window, p.pinned)?;
        }
    }
    let result = groups::reflow(app, changed, pending.as_ref().map(|(w, _)| w.label()));
    if let Some((window, pinned)) = pending {
        let current = saved(&app.state::<Index>().db.lock().unwrap()).map_err(error_message)?;
        show(
            &window,
            current
                .iter()
                .find(|p| p.label() == window.label())
                .map_or(pinned, |p| p.pinned),
        )?;
    }
    result
}

#[cfg(target_os = "macos")]
fn present(window: &WebviewWindow, pinned: bool) -> tauri::Result<()> {
    use objc2_app_kit::{
        NSFloatingWindowLevel, NSNormalWindowLevel, NSWindow,
        NSWindowCollectionBehavior as Behavior,
    };
    let widget = window.clone();
    window.run_on_main_thread(move || {
        let Ok(ptr) = widget.ns_window() else { return };
        // SAFETY: Tauri owns the window, and we use its AppKit handle only
        // inside this main-thread callback.
        let native = unsafe { &*(ptr as *const NSWindow) };
        // Keep Show Desktop from sweeping the widget away like a document.
        // Never pass through the normal app window level or request key focus.
        native.setCollectionBehavior(
            Behavior::Stationary | Behavior::IgnoresCycle | Behavior::FullScreenNone,
        );
        native.setCanHide(false);
        native.setHidesOnDeactivate(false);
        native.setLevel(if pinned {
            NSFloatingWindowLevel
        } else {
            NSNormalWindowLevel - 1
        });
        native.orderFrontRegardless();
    })
}

#[cfg(not(target_os = "macos"))]
fn present(window: &WebviewWindow, pinned: bool) -> tauri::Result<()> {
    if pinned {
        window.set_always_on_bottom(false)?;
        window.set_always_on_top(true)?;
    } else {
        window.set_always_on_top(false)?;
        window.set_always_on_bottom(true)?;
    }
    window.show()
}

fn show(window: &WebviewWindow, pinned: bool) -> Result<(), String> {
    present(window, pinned).map_err(error_message)?;
    let _ = window.emit_to(window.label(), "beam://widget-refresh", ());
    Ok(())
}

fn position(w: &WebviewWindow, p: &Placement, slot: usize) -> tauri::Result<()> {
    let monitors = w.available_monitors()?;
    let saved = p.x.zip(p.y);
    let previous = monitors.iter().find(|m| {
        let a = m.work_area();
        saved.is_some_and(|(x, y)| {
            x >= a.position.x
                && y >= a.position.y
                && x < a.position.x + a.size.width as i32
                && y < a.position.y + a.size.height as i32
        })
    });
    let Some(screen) = previous.cloned().or(w.primary_monitor()?) else {
        return Ok(());
    };
    let a = screen.work_area();
    let scale = screen.scale_factor();
    if !layout::Screen::new(&screen).usable() {
        return Ok(());
    }
    // Reserve the expanded footprint even while a bar is in a default slot.
    let (width, height) = expanded_size(p.small);
    let size = tauri::LogicalSize::new(width, height).to_physical::<i32>(scale);
    let left = a.position.x;
    let top = a.position.y;
    let right = left + (a.size.width as i32 - size.width).max(0);
    let bottom = top + (a.size.height as i32 - size.height).max(0);
    let margin = (16. * scale).round() as i32;
    // Reserve a medium cell so adjacent cards of different sizes never overlap.
    let cell_width = (MEDIUM.0 * scale) as i32 + layout::gap(scale);
    let cell_height = (MEDIUM.1 * scale) as i32 + layout::gap(scale);
    let rows = ((a.size.height as i32 - margin) / cell_height).max(1);
    let (x, y) = previous.and(saved).unwrap_or((
        right - margin - slot as i32 / rows * cell_width,
        top + margin + slot as i32 % rows * cell_height,
    ));
    let target = PhysicalPosition::new(x.clamp(left, right), y.clamp(top, bottom));
    if w.outer_position()? != target {
        w.set_position(target)?;
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn widget_collapse(window: WebviewWindow, collapse: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SYNC.lock().unwrap();
        let index = window.state::<Index>();
        let p = placement(&window, &index.db.lock().unwrap())?;
        if collapsed(&window).map_err(error_message)? == collapse {
            return Ok(());
        }
        let (width, height) = widget_size(p.small, collapse);
        let before = window.outer_position().map_err(error_message)?;
        window
            .set_size(tauri::LogicalSize::new(width, height))
            .map_err(error_message)?;
        // Keep a standalone card's top left stable on platforms that resize
        // from the bottom. Group reflow handles the other aligned edges.
        if window.outer_position().map_err(error_message)? != before {
            window.set_position(before).map_err(error_message)?;
        }
        groups::reflow(window.app_handle(), Some(window.label()), None)
    })
    .await
    .map_err(error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn widget_restore(window: WebviewWindow) -> Result<(), String> {
    if cfg!(target_os = "windows") {
        if !window.label().starts_with(PREFIX) {
            return Err("Invalid widget.".into());
        }
        return restore_windows(window.app_handle().clone()).await;
    }
    let Ok(_guard) = SYNC.try_lock() else {
        return Ok(());
    };
    let (slot, p, grouped) = {
        let index = window.state::<Index>();
        let db = index.db.lock().unwrap();
        let (slot, p) = saved(&db)
            .map_err(error_message)?
            .into_iter()
            .enumerate()
            .find(|(_, p)| p.label() == window.label())
            .ok_or("Invalid widget.")?;
        let grouped = p.grouped(&db)?;
        (slot, p, grouped)
    };
    if grouped {
        groups::reflow(window.app_handle(), None, None)
    } else {
        position(&window, &p, slot).map_err(error_message)
    }
}

// Windows wakes several webviews together. Wait for the work area to settle,
// then restore all cards once, using any drag committed while we waited.
pub(crate) async fn restore_windows(app: AppHandle) -> Result<(), String> {
    static REQUEST: AtomicU64 = AtomicU64::new(0);
    let request = REQUEST.fetch_add(1, Ordering::Relaxed) + 1;
    tokio::time::sleep(Duration::from_millis(250)).await;
    if request != REQUEST.load(Ordering::Relaxed) {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SYNC.lock().unwrap();
        if request != REQUEST.load(Ordering::Relaxed) || HIDDEN.load(Ordering::Relaxed) {
            return Ok(());
        }
        groups::restore(&app)
    })
    .await
    .map_err(error_message)?
}

// Serialize native movement with window creation/destruction, without holding
// a database lock across UI calls or blocking Tauri's async executor.
async fn gesture<T: Send + 'static>(
    window: WebviewWindow,
    action: impl FnOnce(&WebviewWindow, &groups::Desktop, layout::Card) -> Result<T, String>
        + Send
        + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SYNC.lock().unwrap();
        let app = window.app_handle();
        let desk = groups::Desktop::capture(app, None)?;
        let card = desk
            .cards
            .get(window.label())
            .copied()
            .ok_or("Invalid widget.")?;
        let result = action(&window, &desk, card);
        if result.is_err() {
            // Discard a partial preview if a window or its placement changed mid-drag.
            sync(app);
        }
        result
    })
    .await
    .map_err(error_message)?
}

#[tauri::command]
#[specta::specta]
pub async fn widget_detach(window: WebviewWindow) -> Result<(), String> {
    gesture(window, |window, desk, card| {
        desk.detach(window.app_handle(), window.label(), card)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn widget_drag(
    window: WebviewWindow,
    offset_x: f64,
    offset_y: f64,
    independent: bool,
) -> Result<(), String> {
    gesture(window, move |window, desk, _| {
        snap::drag(window, desk, offset_x, offset_y, independent)
    })
    .await
}
