mod ai;
mod browser;
mod core;
mod db;
mod editor_windows;
mod i18n;
mod icons;
mod image_decode;
mod index;
mod launcher;
mod launcher_window;
mod plugins;
mod preferences;
mod reset;
mod search_folders;
mod shortcut_capture;
mod terminal;
mod tray;
mod updates;
mod watch;

use browser::{browser_target, normalize_browser_url, open_browser};
use launcher_window::{
    acquire_dialog_guard, focus_launcher, hide_launcher, launcher_screen, show_launcher,
};
use serde::Deserialize;
use specta::Type;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_global_shortcut::ShortcutState;
use tauri_plugin_opener::OpenerExt;
use tauri_specta::{collect_commands, Builder, ErrorHandlingMode};

use crate::{
    core::search::{in_scope, SearchFilters, SearchScope},
    index::{Index, IndexStatus},
    preferences::PreferenceState,
    watch::FileWatch,
};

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
        let mut result = app
            .state::<plugins::Registry>()
            .search(query.trim(), scope, indexed);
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
async fn execute_action(
    app: AppHandle,
    path: String,
    action: ItemAction,
    query: String,
) -> Result<(), String> {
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
            search_folders::edit_application_folder,
            search_folders::choose_folder,
            search_folders::remove_folder,
            preferences::preferences,
            preferences::terminal_options,
            preferences::set_preferred_terminal,
            preferences::open_preferences,
            preferences::open_about_link,
            preferences::set_language,
            preferences::set_appearance,
            preferences::set_search_ranking,
            preferences::clear_search_history,
            preferences::set_opacity,
            preferences::set_open_at_login,
            preferences::set_launcher_shortcut,
            preferences::set_launcher_action_shortcut,
            preferences::reset_all_shortcuts,
            reset::reset_beam,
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
            plugins::dynamic::widgets::desktop_widgets,
            plugins::dynamic::widgets::toggle_widgets,
            plugins::dynamic::widgets::widget_controls,
            plugins::dynamic::widgets::configure_widget,
            plugins::dynamic::widgets::widget_restore,
            plugins::dynamic::widgets::widget_drag,
            plugins::dynamic::widgets::widget_detach,
            plugins::dynamic::widgets::widget_collapse,
            plugins::dynamic::widgets::widget_menu,
            plugins::dynamic::widgets::widget_choices,
            plugins::dynamic::widgets::widget_select,
            plugins::dynamic::widgets::widget_input,
            plugins::dynamic::widgets::widget_commit,
            plugins::dynamic::widgets::widget_open,
            plugins::dynamic::plugin_load_bundle,
            plugins::dynamic::open_plugin_settings_action,
            plugins::dynamic::test_ai_connection,
            ai::images::prepare_chat_image,
            ai::read_page,
            ai::cancel_page,
            ai::open_source,
            plugins::dynamic::plugin_http,
            plugins::dynamic::plugin_cancel_http,
            plugins::dynamic::plugin_network_grant,
            plugins::dynamic::plugin_resource,
            plugins::dynamic::agent_request,
            plugins::dynamic::drafts::plugin_draft,
            plugins::dynamic::plugin_pick_color,
            plugins::dynamic::plugin_storage_get,
            plugins::dynamic::plugin_copy,
            plugins::dynamic::plugin_storage_set,
            plugins::dynamic::plugin_storage_remove,
            plugins::dynamic::plugin_workspace,
            plugins::dynamic::insert_markdown_image,
            plugins::dynamic::list_workspace_attachments,
            plugins::dynamic::reveal_workspace_attachment,
            plugins::dynamic::move_workspace_attachment,
            plugins::dynamic::move_workspace_folder,
            plugins::dynamic::rename_workspace_file,
            plugins::dynamic::trash_workspace_attachment,
            plugins::dynamic::import_workspace_file,
            plugins::dynamic::preview_markdown_image,
            plugins::dynamic::workspace_folder,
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
            editor_windows::set_editor_always_on_top,
            editor_windows::close_plugin_window,
            plugins::dynamic::reminders::reminder_list,
            plugins::dynamic::reminders::reminder_action,
            plugins::dynamic::capture::capture_open,
            plugins::dynamic::capture::capture_save,
            plugins::dynamic::capture::capture_control,
            launcher_window::hide_window,
            launcher_window::set_launcher_keep_visible,
            launcher_window::set_launcher_leave_guard,
            launcher_window::resize_launcher,
            launcher_window::launcher_ready
        ]);
    #[cfg(debug_assertions)]
    if std::env::args().any(|arg| arg == "--export-bindings") {
        bindings
            .constant("WEB_COMMAND_ID", plugins::command_id("core", "web"))
            .constant(
                "MAC_LAUNCHER_SHORTCUTS",
                preferences::launcher_defaults(true),
            )
            .constant(
                "WINDOWS_LAUNCHER_SHORTCUTS",
                preferences::launcher_defaults(false),
            )
            .export(
                specta_typescript::Typescript::default(),
                concat!(env!("CARGO_MANIFEST_DIR"), "/../src/bindings.ts"),
            )
            .expect("Could not export Beam’s IPC bindings");
        return;
    }

    tauri::Builder::default()
        .manage(launcher_window::NativeState::new(
            launcher_window::should_show_on_launch(std::env::args().skip(1)),
        ))
        .manage(editor_windows::Windows::default())
        .register_uri_scheme_protocol("beam-capture", |context, _| {
            plugins::dynamic::capture::preview(context.webview_label())
        })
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
            let (mut db, reset) = reset::open(app.handle(), &data)?;
            if !db.defaults_seeded()? {
                db.replace_roots(&search_folders::defaults(app.handle()))?;
                if !reset {
                    preferences::enable_login_on_first_launch(app.handle());
                }
            }
            app.manage(PreferenceState::load(app.handle(), &db, reset)?);
            let plugin_paths = plugins::dynamic::PluginPaths::from_app(app.handle())?;
            let watch_plugins_dir = plugin_paths.user_dir.clone();
            let registry = plugins::Registry::with_paths(&db, plugin_paths)?;
            app.manage(registry);
            app.manage(ai::Reader::new());
            app.manage(plugins::dynamic::Workspaces::default());
            app.manage(Index::new(db)?);
            app.manage(icons::ResultIcons::default());
            launcher_window::setup(app.handle(), reset);
            tray::setup(app.handle())?;
            plugins::dynamic::widgets::sync(app.handle());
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
                WindowEvent::Focused(false) => {
                    launcher_window::launcher_lost_focus(window.app_handle())
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("Could not start Beam")
        .run(|_app, _event| {
            if let tauri::RunEvent::WindowEvent {
                ref label,
                event: WindowEvent::Destroyed,
                ..
            } = _event
            {
                if label == "capture" {
                    plugins::dynamic::capture::close();
                }
                plugins::dynamic::drafts::flush(_app, Some(label));
                plugins::dynamic::history::forget_window(label);
                if label.starts_with(editor_windows::PREFIX) {
                    editor_windows::destroyed(_app, label);
                }
            }
            if matches!(_event, tauri::RunEvent::Exit) {
                plugins::dynamic::capture::cleanup();
            }
            if matches!(_event, tauri::RunEvent::Resumed) {
                #[cfg(target_os = "windows")]
                {
                    let app = _app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Err(error) = plugins::dynamic::widgets::restore_windows(app).await {
                            eprintln!("Desktop widget error: {error}");
                        }
                    });
                }
                #[cfg(not(target_os = "windows"))]
                plugins::dynamic::widgets::sync(_app);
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
