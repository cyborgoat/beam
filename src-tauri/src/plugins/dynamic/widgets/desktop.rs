use super::*;
use tauri::{PhysicalPosition, WebviewWindowBuilder};

const MEDIUM: (f64, f64) = (324., 258.);
const SMALL: (f64, f64) = (266., 178.);
static SYNC: Mutex<()> = Mutex::new(());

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

pub(super) fn reconcile(app: &AppHandle, changed: Option<&str>) -> Result<(), String> {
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
        let (width, height) = if p.small { SMALL } else { MEDIUM };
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
                w.set_size(tauri::LogicalSize::new(width, height))
                    .map_err(error_message)?;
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
        window.show().map_err(error_message)?;
        let _ = window.emit_to(&label, "beam://widget-refresh", ());
    }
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
    let size = w
        .outer_size()?
        .to_logical::<f64>(w.scale_factor()?)
        .to_physical::<i32>(scale);
    let left = a.position.x;
    let top = a.position.y;
    let right = left + (a.size.width as i32 - size.width).max(0);
    let bottom = top + (a.size.height as i32 - size.height).max(0);
    let margin = (16. * scale) as i32;
    // Reserve a medium cell so adjacent cards of different sizes never overlap.
    let cell_width = (MEDIUM.0 * scale) as i32 + margin;
    let cell_height = (MEDIUM.1 * scale) as i32 + margin;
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
pub async fn widget_position(window: WebviewWindow, restore: bool) -> Result<(), String> {
    if restore {
        let placements =
            saved(&window.state::<Index>().db.lock().unwrap()).map_err(error_message)?;
        let (slot, p) = placements
            .iter()
            .enumerate()
            .find(|(_, p)| p.label() == window.label())
            .ok_or("Invalid widget.")?;
        return position(&window, p, slot).map_err(error_message);
    }
    let (plugin, widget) = window
        .label()
        .strip_prefix(PREFIX)
        .and_then(|l| l.split_once(':'))
        .ok_or("Invalid widget.")?;
    let pos = window.outer_position().map_err(error_message)?;
    window
        .state::<Index>()
        .db
        .lock()
        .unwrap()
        .0
        .execute(
            "UPDATE widget_placements SET x=?3,y=?4 WHERE plugin=?1 AND widget=?2 AND hidden=0",
            params![plugin, widget, pos.x, pos.y],
        )
        .map_err(error_message)?;
    Ok(())
}
