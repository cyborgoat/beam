//! Native popups can extend beyond a widget, including its collapsed bar.
use super::*;
use tauri::menu::{CheckMenuItem, MenuBuilder, MenuEvent, MenuItem};

fn action_for<'a>(label: &str, id: &'a str) -> Option<&'a str> {
    let (target, action) = id.split_once('/')?;
    (target == label).then_some(action)
}

// Menu events are app-wide. Only the originating widget handles a selection.
pub(super) fn selected(window: &tauri::Window, event: MenuEvent) {
    let label = window.label();
    if let Some(action) = action_for(label, event.id.as_ref()) {
        let _ = window.emit_to(label, "beam://widget-menu", action);
    }
}

#[tauri::command]
#[specta::specta]
pub async fn widget_menu(window: WebviewWindow) -> Result<(), String> {
    // Opening a menu can block until dismissal. Release the DB and never
    // hold the desktop layout lock while the user is choosing an action.
    tauri::async_runtime::spawn_blocking(move || {
        let small = {
            let index = window.state::<Index>();
            let db = index.db.lock().unwrap();
            placement(&window, &db)?.small
        };
        popup(&window, small).map_err(error_message)
    })
    .await
    .map_err(error_message)?
}

/// Only numeric indices travel through app-wide menu events. Plugin text
/// cannot collide with window actions or identify another widget.
#[tauri::command]
#[specta::specta]
pub async fn widget_choices(
    window: WebviewWindow,
    token: u32,
    options: Vec<(String, bool)>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        {
            let index = window.state::<Index>();
            let db = index.db.lock().unwrap();
            placement(&window, &db)?;
        }
        if options.is_empty() || options.len() > 1001 {
            return Err("Invalid menu.".into());
        }
        let menu = MenuBuilder::new(&window).build().map_err(error_message)?;
        for (i, (label, checked)) in options.into_iter().enumerate() {
            let id = format!("{}/choice/{token}/{i}", window.label());
            let item = CheckMenuItem::with_id(
                &window,
                id,
                label.replace('&', "&&"),
                true,
                checked,
                None::<&str>,
            )
            .map_err(error_message)?;
            menu.append(&item).map_err(error_message)?;
        }
        window.popup_menu(&menu).map_err(error_message)
    })
    .await
    .map_err(error_message)?
}

fn popup(window: &WebviewWindow, small: bool) -> tauri::Result<()> {
    let id = |action: &str| format!("{}/{action}", window.label());
    let check = |action: &str, text: &str, checked: bool| {
        CheckMenuItem::with_id(window, id(action), text, true, checked, None::<&str>)
    };
    let menu = MenuBuilder::new(window)
        .item(&MenuItem::new(
            window,
            crate::i18n::tr("Size"),
            false,
            None::<&str>,
        )?)
        .item(&check("small", crate::i18n::tr("Small"), small)?)
        .item(&check("medium", crate::i18n::tr("Medium"), !small)?)
        .separator()
        .text(id("horizontal"), crate::i18n::tr("Link Horizontally"))
        .text(id("vertical"), crate::i18n::tr("Link Vertically"))
        .separator()
        .text(id("hide"), crate::i18n::tr("Hide Widget"))
        .separator()
        .text(id("settings"), crate::i18n::tr("Edit Widgets…"))
        .build()?;
    window.popup_menu(&menu)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_selection_is_scoped_to_the_exact_widget() {
        let label = "widget-fixture:one";
        assert_eq!(action_for(label, "widget-fixture:one/hide"), Some("hide"));
        assert_eq!(action_for(label, "widget-fixture:one-more/hide"), None);
        assert_eq!(action_for(label, "widget-other:one/hide"), None);
        assert_eq!(action_for(label, "quit"), None);
    }
}
