use crate::{
    plugins,
    preferences::{self, PreferencesSection},
    show_launcher, updates,
};
use tauri::{
    image::Image,
    menu::{IconMenuItem, IsMenuItem, Menu, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager,
};

struct Labels(Vec<(IconMenuItem<tauri::Wry>, &'static str)>);

pub(crate) fn refresh_language(app: &AppHandle) {
    if let Some(labels) = app.try_state::<Labels>() {
        for (item, text) in &labels.0 {
            let _ = item.set_text(crate::i18n::tr(text));
        }
    }
    plugins::dynamic::widgets::notify(app);
}

pub(crate) fn setup(app: &AppHandle) -> tauri::Result<()> {
    let mut labels = Vec::new();
    let mut item = |id, title: &'static str, icon| -> tauri::Result<_> {
        let item = tray_menu_item(app, id, title, icon)?;
        labels.push((item.clone(), title));
        Ok(item)
    };
    let show = item(
        "show",
        "Open Beam",
        tauri::include_image!("icons/tray/open.png"),
    )?;
    let preferences = item(
        "preferences",
        "Settings…",
        tauri::include_image!("icons/tray/settings.png"),
    )?;
    let check_for_updates = item(
        "check_for_updates",
        "Check for Updates…",
        tauri::include_image!("icons/tray/updates.png"),
    )?;
    let about = item(
        "about",
        "About Beam",
        tauri::include_image!("icons/tray/about.png"),
    )?;
    let quit = item(
        "quit",
        "Quit Beam",
        tauri::include_image!("icons/tray/quit.png"),
    )?;
    let widgets = tauri::menu::MenuItem::with_id(
        app,
        "widgets",
        crate::i18n::tr("Hide Widgets"),
        true,
        None::<&str>,
    )?;
    let menu = build_tray_menu(
        app,
        &[
            &show,
            &widgets,
            &PredefinedMenuItem::separator(app)?,
            &preferences,
            &PredefinedMenuItem::separator(app)?,
            &check_for_updates,
            &about,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    app.manage(Labels(labels));
    app.manage(updates::UpdateCheck::new(check_for_updates));
    app.manage(plugins::dynamic::widgets::TrayItem(widgets));

    let mut tray = TrayIconBuilder::new()
        .menu(&menu)
        .show_menu_on_left_click(true)
        .tooltip("Beam")
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "widgets" => plugins::dynamic::widgets::toggle(app),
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
    let item = IconMenuItem::with_id(app, id, crate::i18n::tr(title), true, None, None::<&str>)?;
    item.set_icon_templated(Some(icon))?;
    Ok(item)
}
