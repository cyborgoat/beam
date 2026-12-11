use std::sync::{
    atomic::{AtomicU32, Ordering},
    Mutex,
};

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Emitter, Manager, Theme, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

use crate::{
    db::{clamp_opacity, Database},
    error_message,
    index::Index,
};

pub const WINDOW_LABEL: &str = "preferences";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum Appearance {
    Dark,
    Light,
    System,
}

impl Appearance {
    pub fn from_storage(value: &str) -> Self {
        match value {
            "light" => Self::Light,
            "system" => Self::System,
            _ => Self::Dark,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Dark => "dark",
            Self::Light => "light",
            Self::System => "system",
        }
    }

    fn apply(self, app: &AppHandle) {
        let theme = match self {
            Self::Dark => Some(Theme::Dark),
            Self::Light => Some(Theme::Light),
            Self::System => None,
        };
        app.set_theme(theme);
        for window in app.webview_windows().into_values() {
            let _ = window.set_theme(theme);
        }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum PreferencesSection {
    Hotkeys,
    Appearance,
    Indexing,
}

#[derive(Clone, Serialize, Type)]
pub struct Preferences {
    appearance: Appearance,
    opacity: u8,
    configured_shortcut: Option<String>,
    active_shortcut: Option<String>,
    tutorial_completed: bool,
    section: PreferencesSection,
}

struct Settings {
    data: Preferences,
    active: Option<Shortcut>,
}

pub struct PreferenceState {
    settings: Mutex<Settings>,
    active_id: AtomicU32,
    recording_session: AtomicU32,
}

#[derive(Clone, Serialize)]
struct RecordedShortcut {
    session: u32,
    shortcut: String,
}

fn default_shortcuts() -> [Shortcut; 2] {
    [Modifiers::ALT, Modifiers::ALT | Modifiers::SHIFT]
        .map(|modifiers| Shortcut::new(Some(modifiers), Code::Space))
}

fn register_first(
    app: &AppHandle,
    candidates: impl IntoIterator<Item = Shortcut>,
    active: Option<Shortcut>,
) -> Option<Shortcut> {
    candidates.into_iter().find(|candidate| {
        active == Some(*candidate) || app.global_shortcut().register(*candidate).is_ok()
    })
}

fn parse_shortcut(text: &str) -> Result<Shortcut, String> {
    let shortcut: Shortcut = text
        .parse()
        .map_err(|_| "That shortcut is not supported.")?;
    if !shortcut
        .mods
        .intersects(Modifiers::ALT | Modifiers::CONTROL | Modifiers::SUPER)
    {
        return Err("Include Alt, Control, or Command/Windows in the shortcut.".into());
    }
    Ok(shortcut)
}

impl PreferenceState {
    pub fn load(app: &AppHandle, db: &Database) -> rusqlite::Result<Self> {
        let (appearance, configured_shortcut) = db.preferences()?;
        let opacity = db.opacity()?;
        let tutorial_completed = db.tutorial_completed()?;
        let configured = configured_shortcut
            .as_deref()
            .and_then(|text| parse_shortcut(text).ok());
        let active = register_first(app, configured.into_iter().chain(default_shortcuts()), None);
        appearance.apply(app);
        Ok(Self {
            settings: Mutex::new(Settings {
                data: Preferences {
                    appearance,
                    opacity,
                    configured_shortcut,
                    active_shortcut: active.map(|shortcut| shortcut.to_string()),
                    tutorial_completed,
                    section: PreferencesSection::Hotkeys,
                },
                active,
            }),
            active_id: AtomicU32::new(active.map_or(0, |shortcut| shortcut.id())),
            recording_session: AtomicU32::new(0),
        })
    }

    pub fn is_recording(&self) -> bool {
        self.recording_session.load(Ordering::Acquire) != 0
    }

    pub(crate) fn is_tutorial_active(&self) -> bool {
        self.settings
            .lock()
            .map(|settings| !settings.data.tutorial_completed)
            .unwrap_or(false)
    }

    pub fn stop_recording(&self, app: &AppHandle) {
        self.recording_session.store(0, Ordering::Release);
        crate::shortcut_capture::stop(app);
    }

    pub fn should_toggle_launcher(&self, app: &AppHandle, shortcut: &Shortcut) -> bool {
        if self.active_id.load(Ordering::Acquire) != shortcut.id() {
            return false;
        }
        let session = self.recording_session.load(Ordering::Acquire);
        if session != 0 {
            let _ = app.emit_to(
                tauri::EventTarget::webview_window(WINDOW_LABEL),
                "beam://shortcut-recorded",
                RecordedShortcut {
                    session,
                    shortcut: shortcut.to_string(),
                },
            );
        }
        session == 0
    }
}

fn publish(app: &AppHandle, data: &Preferences) {
    let _ = app.emit("beam://preferences-changed", data.clone());
}

#[tauri::command]
#[specta::specta]
pub fn preferences(app: AppHandle) -> Preferences {
    app.state::<PreferenceState>()
        .settings
        .lock()
        .unwrap()
        .data
        .clone()
}

#[tauri::command]
#[specta::specta]
pub fn open_preferences(app: AppHandle, section: PreferencesSection) -> Result<(), String> {
    let window = app
        .get_webview_window(WINDOW_LABEL)
        .ok_or("Preferences window is unavailable.")?;
    let state = app.state::<PreferenceState>();
    state.settings.lock().unwrap().data.section = section;
    state.stop_recording(&app);
    crate::hide_launcher(&app);
    window.show().map_err(error_message)?;
    window.set_focus().map_err(error_message)?;
    let _ = window.emit("beam://preferences-section", section);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn set_opacity(app: AppHandle, opacity: u8) -> Result<Preferences, String> {
    let clamped = clamp_opacity(i64::from(opacity));
    let state = app.state::<PreferenceState>();
    app.state::<Index>()
        .db
        .lock()
        .unwrap()
        .save_opacity(clamped)
        .map_err(error_message)?;
    let mut settings = state.settings.lock().unwrap();
    settings.data.opacity = clamped;
    let data = settings.data.clone();
    drop(settings);
    publish(&app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn set_appearance(app: AppHandle, appearance: Appearance) -> Result<Preferences, String> {
    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    app.state::<Index>()
        .db
        .lock()
        .unwrap()
        .save_preferences(appearance, settings.data.configured_shortcut.as_deref())
        .map_err(error_message)?;
    settings.data.appearance = appearance;
    let data = settings.data.clone();
    drop(settings);
    appearance.apply(&app);
    publish(&app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn set_shortcut_recording(window: WebviewWindow, session: Option<u32>) -> Result<(), String> {
    if window.label() != WINDOW_LABEL {
        return Err("Open Preferences to record a shortcut.".into());
    }
    if session.is_some() && !window.is_focused().map_err(error_message)? {
        return Err("Focus Preferences to record a shortcut.".into());
    }
    let state = window.state::<PreferenceState>();
    if let Some(id) = session {
        state.recording_session.store(id, Ordering::Release);
        if let Err(err) = crate::shortcut_capture::start(&window, id) {
            state.recording_session.store(0, Ordering::Release);
            return Err(err);
        }
    } else {
        state.stop_recording(window.app_handle());
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn set_launcher_shortcut(
    app: AppHandle,
    shortcut: Option<String>,
) -> Result<Preferences, String> {
    let candidate = shortcut.as_deref().map(parse_shortcut).transpose()?;
    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    let previous = settings.active;
    let next = match candidate {
        Some(candidate) => register_first(&app, [candidate], previous)
            .ok_or("Could not register that shortcut. It may be in use by another app.")?,
        None => register_first(&app, default_shortcuts(), previous)
            .ok_or("Both default shortcuts are in use. Choose another shortcut.")?,
    };
    let changed = previous != Some(next);
    let manager = app.global_shortcut();
    let configured = candidate.map(|shortcut| shortcut.to_string());
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    if let Err(error) = db.save_preferences(settings.data.appearance, configured.as_deref()) {
        if changed {
            let _ = manager.unregister(next);
        }
        return Err(error_message(error));
    }

    settings.active = Some(next);
    state.active_id.store(next.id(), Ordering::Release);
    settings.data.configured_shortcut = configured;
    settings.data.active_shortcut = Some(next.to_string());
    let data = settings.data.clone();
    drop(db);
    drop(settings);
    if changed {
        if let Some(previous) = previous {
            // The handler only accepts the active ID, even if the OS fails to release the old one.
            let _ = manager.unregister(previous);
        }
    }
    publish(&app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn complete_tutorial(app: AppHandle) -> Result<Preferences, String> {
    set_tutorial_completed(app, true)
}

#[tauri::command]
#[specta::specta]
pub fn restart_tutorial(app: AppHandle) -> Result<Preferences, String> {
    let data = set_tutorial_completed(app.clone(), false)?;
    crate::show_launcher(&app, false);
    Ok(data)
}

fn set_tutorial_completed(app: AppHandle, completed: bool) -> Result<Preferences, String> {
    let state = app.state::<PreferenceState>();
    app.state::<Index>()
        .db
        .lock()
        .unwrap()
        .set_tutorial_completed(completed)
        .map_err(error_message)?;
    let mut settings = state.settings.lock().unwrap();
    settings.data.tutorial_completed = completed;
    let data = settings.data.clone();
    drop(settings);
    publish(&app, &data);
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn preferences_persist_a_valid_shortcut_and_theme() {
        let db = Database::open(Path::new(":memory:")).unwrap();
        assert_eq!(db.preferences().unwrap(), (Appearance::Dark, None));
        assert!(parse_shortcut("KeyK").is_err());
        let shortcut = parse_shortcut("Control+Alt+KeyK").unwrap().to_string();
        assert_eq!(parse_shortcut(&shortcut).unwrap().to_string(), shortcut);
        db.save_preferences(Appearance::System, Some(&shortcut))
            .unwrap();
        assert_eq!(
            db.preferences().unwrap(),
            (Appearance::System, Some(shortcut))
        );
    }
}
