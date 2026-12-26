use super::*;
use tauri::{PhysicalPosition, WebviewWindowBuilder};

mod groups;
mod layout;
mod snap;

const MEDIUM: (f64, f64) = (324., 258.);
const SMALL: (f64, f64) = (266., 178.);
const COLLAPSED: (f64, f64) = (32., 28.);
static SYNC: Mutex<()> = Mutex::new(());

fn expanded_size(small: bool) -> (f64, f64) {
    if small {
        SMALL
    } else {
        MEDIUM
    }
}

// These windows aren't user-resizable. The native size owns the temporary
// state so a newly opened window always uses the saved card size.
fn collapsed(window: &WebviewWindow) -> tauri::Result<bool> {
    Ok(window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?)
        .width
        < 100.)
}

pub struct TrayItem(pub tauri::menu::MenuItem<tauri::Wry>);

pub(super) fn notify(app: &AppHandle) {
    let hidden = HIDDEN.load(Ordering::Relaxed);
    if let Some(item) = app.try_state::<TrayItem>() {
        let _ = item.0.set_text(if hidden {
            "Show Widgets"
        } else {
            "Hide Widgets"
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
    for (slot, p) in placements.iter().enumerate().filter(|(_, p)| !p.hidden) {
        let label = p.label();
        let (width, height) = expanded_size(p.small);
        let window = match app.get_webview_window(&label) {
            // Editing a sibling must not rerun a worker or dismiss its confirmation.
            Some(_) if changed.is_some_and(|target| target != label) => continue,
            Some(w) => {
                // Clear the old level first. On macOS clearing either flag sets normal level.
                if p.pinned {
                    w.set_always_on_bottom(false).map_err(error_message)?;
                    w.set_always_on_top(true).map_err(error_message)?;
                } else {
                    w.set_always_on_top(false).map_err(error_message)?;
                    w.set_always_on_bottom(true).map_err(error_message)?;
                }
                if !collapsed(&w).map_err(error_message)? {
                    w.set_size(tauri::LogicalSize::new(width, height))
                        .map_err(error_message)?;
                }
                w
            }
            None => WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::default())
                .title("Beam Widget")
                .visible(false)
                .focused(false)
                .focusable(false)
                .accept_first_mouse(true)
                .decorations(false)
                .shadow(false)
                .transparent(true)
                .resizable(false)
                .skip_taskbar(true)
                .always_on_bottom(!p.pinned)
                .always_on_top(p.pinned)
                .inner_size(width, height)
                .disable_drag_drop_handler()
                .build()
                .map_err(error_message)?,
        };
        position(&window, p, slot).map_err(error_message)?;
        if change == Some((label.as_str(), PlacementEffect::Enable)) {
            // Choose the final position before the first paint to avoid a jump.
            pending = Some(window);
        } else {
            show(&window)?;
        }
    }
    let result = groups::reflow(app, changed, pending.as_ref().map(|w| w.label()));
    if let Some(window) = pending {
        show(&window)?;
    }
    result
}

fn show(window: &WebviewWindow) -> Result<(), String> {
    window.show().map_err(error_message)?;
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
    // Reserve the expanded footprint even while an icon is in a default slot.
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
        let (width, height) = if collapse {
            COLLAPSED
        } else {
            expanded_size(p.small)
        };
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
    let Ok(_guard) = SYNC.try_lock() else {
        return Ok(());
    };
    let (placements, grouped) = {
        let index = window.state::<Index>();
        let db = index.db.lock().unwrap();
        (
            saved(&db).map_err(error_message)?,
            groups::read(&db)
                .map_err(error_message)?
                .iter()
                .any(|g| g.contains(window.label())),
        )
    };
    let (slot, p) = placements
        .iter()
        .enumerate()
        .find(|(_, p)| p.label() == window.label())
        .ok_or("Invalid widget.")?;
    if grouped {
        groups::reflow(window.app_handle(), None, None)
    } else {
        position(&window, p, slot).map_err(error_message)
    }
}

// Serialize native movement with window creation/destruction, without holding
// a database lock across UI calls or blocking Tauri's async executor.
async fn gesture(window: WebviewWindow, drag: Option<(f64, f64, bool)>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = SYNC.lock().unwrap();
        let app = window.app_handle();
        let desk = groups::Desktop::capture(app, None)?;
        let card = desk
            .cards
            .get(window.label())
            .copied()
            .ok_or("Invalid widget.")?;
        let result = if let Some((x, y, independent)) = drag {
            snap::drag(&window, &desk, x, y, independent)
        } else {
            desk.detach(app, window.label(), card)
        };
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
    gesture(window, None).await
}

#[tauri::command]
#[specta::specta]
pub async fn widget_drag(
    window: WebviewWindow,
    offset_x: f64,
    offset_y: f64,
    independent: bool,
) -> Result<(), String> {
    gesture(window, Some((offset_x, offset_y, independent))).await
}
