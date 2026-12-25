#[cfg(not(target_os = "windows"))]
use tauri::{AppHandle, WebviewWindow};
#[cfg(any(target_os = "windows", test))]
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};

/// Maps a Windows virtual-key code (plus its extended-key flag) to a
/// `tauri_plugin_global_shortcut::Code` so shortcuts captured via
/// `WH_KEYBOARD_LL` produce the exact same strings as WebView `KeyboardEvent.code`.
#[cfg(any(target_os = "windows", test))]
fn windows_vk_to_code(vk: u32, extended: bool) -> Option<Code> {
    match vk {
        0x08 => Some(Code::Backspace),
        0x09 => Some(Code::Tab),
        0x0D => Some(if extended {
            Code::NumpadEnter
        } else {
            Code::Enter
        }),
        0x20 => Some(Code::Space),
        0x21 => Some(Code::PageUp),
        0x22 => Some(Code::PageDown),
        0x23 => Some(Code::End),
        0x24 => Some(Code::Home),
        0x25 => Some(Code::ArrowLeft),
        0x26 => Some(Code::ArrowUp),
        0x27 => Some(Code::ArrowRight),
        0x28 => Some(Code::ArrowDown),
        0x2D => Some(Code::Insert),
        0x2E => Some(Code::Delete),
        0x30 => Some(Code::Digit0),
        0x31 => Some(Code::Digit1),
        0x32 => Some(Code::Digit2),
        0x33 => Some(Code::Digit3),
        0x34 => Some(Code::Digit4),
        0x35 => Some(Code::Digit5),
        0x36 => Some(Code::Digit6),
        0x37 => Some(Code::Digit7),
        0x38 => Some(Code::Digit8),
        0x39 => Some(Code::Digit9),
        0x41 => Some(Code::KeyA),
        0x42 => Some(Code::KeyB),
        0x43 => Some(Code::KeyC),
        0x44 => Some(Code::KeyD),
        0x45 => Some(Code::KeyE),
        0x46 => Some(Code::KeyF),
        0x47 => Some(Code::KeyG),
        0x48 => Some(Code::KeyH),
        0x49 => Some(Code::KeyI),
        0x4A => Some(Code::KeyJ),
        0x4B => Some(Code::KeyK),
        0x4C => Some(Code::KeyL),
        0x4D => Some(Code::KeyM),
        0x4E => Some(Code::KeyN),
        0x4F => Some(Code::KeyO),
        0x50 => Some(Code::KeyP),
        0x51 => Some(Code::KeyQ),
        0x52 => Some(Code::KeyR),
        0x53 => Some(Code::KeyS),
        0x54 => Some(Code::KeyT),
        0x55 => Some(Code::KeyU),
        0x56 => Some(Code::KeyV),
        0x57 => Some(Code::KeyW),
        0x58 => Some(Code::KeyX),
        0x59 => Some(Code::KeyY),
        0x5A => Some(Code::KeyZ),
        0x60 => Some(Code::Numpad0),
        0x61 => Some(Code::Numpad1),
        0x62 => Some(Code::Numpad2),
        0x63 => Some(Code::Numpad3),
        0x64 => Some(Code::Numpad4),
        0x65 => Some(Code::Numpad5),
        0x66 => Some(Code::Numpad6),
        0x67 => Some(Code::Numpad7),
        0x68 => Some(Code::Numpad8),
        0x69 => Some(Code::Numpad9),
        0x6A => Some(Code::NumpadMultiply),
        0x6B => Some(Code::NumpadAdd),
        0x6D => Some(Code::NumpadSubtract),
        0x6E => Some(Code::NumpadDecimal),
        0x6F => Some(Code::NumpadDivide),
        0x70 => Some(Code::F1),
        0x71 => Some(Code::F2),
        0x72 => Some(Code::F3),
        0x73 => Some(Code::F4),
        0x74 => Some(Code::F5),
        0x75 => Some(Code::F6),
        0x76 => Some(Code::F7),
        0x77 => Some(Code::F8),
        0x78 => Some(Code::F9),
        0x79 => Some(Code::F10),
        0x7A => Some(Code::F11),
        0x7B => Some(Code::F12),
        0x7C => Some(Code::F13),
        0x7D => Some(Code::F14),
        0x7E => Some(Code::F15),
        0x7F => Some(Code::F16),
        0x80 => Some(Code::F17),
        0x81 => Some(Code::F18),
        0x82 => Some(Code::F19),
        0x83 => Some(Code::F20),
        0x84 => Some(Code::F21),
        0x85 => Some(Code::F22),
        0x86 => Some(Code::F23),
        0x87 => Some(Code::F24),
        0xBA => Some(Code::Semicolon),
        0xBB => Some(Code::Equal),
        0xBC => Some(Code::Comma),
        0xBD => Some(Code::Minus),
        0xBE => Some(Code::Period),
        0xBF => Some(Code::Slash),
        0xC0 => Some(Code::Backquote),
        0xDB => Some(Code::BracketLeft),
        0xDC => Some(Code::Backslash),
        0xDD => Some(Code::BracketRight),
        0xDE => Some(Code::Quote),
        _ => None,
    }
}

#[cfg(any(target_os = "windows", test))]
fn build_windows_shortcut(
    ctrl: bool,
    alt: bool,
    shift: bool,
    super_key: bool,
    vk: u32,
    extended: bool,
) -> Option<Shortcut> {
    if !ctrl && !alt && !super_key {
        return None;
    }
    let code = windows_vk_to_code(vk, extended)?;
    let mut mods = Modifiers::empty();
    if ctrl {
        mods |= Modifiers::CONTROL;
    }
    if alt {
        mods |= Modifiers::ALT;
    }
    if shift {
        mods |= Modifiers::SHIFT;
    }
    if super_key {
        mods |= Modifiers::SUPER;
    }
    Some(Shortcut::new(Some(mods), code))
}

#[cfg(not(target_os = "windows"))]
pub fn start(_window: &WebviewWindow, _session: u32) -> Result<(), String> {
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn stop(_app: &AppHandle) {}

#[cfg(target_os = "windows")]
mod platform {
    use std::{
        ffi::c_void,
        sync::{
            atomic::{AtomicIsize, AtomicU32, Ordering},
            mpsc::{self, Sender},
            OnceLock,
        },
        thread,
    };

    use serde::Serialize;
    use tauri::{AppHandle, Emitter, EventTarget, Manager, WebviewWindow};
    use windows::Win32::{
        Foundation::{LPARAM, LRESULT, WPARAM},
        UI::{
            Input::KeyboardAndMouse::GetAsyncKeyState,
            WindowsAndMessaging::{
                CallNextHookEx, GetForegroundWindow, SetWindowsHookExW, UnhookWindowsHookEx, HHOOK,
                KBDLLHOOKSTRUCT, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
            },
        },
    };

    use super::build_windows_shortcut;
    use crate::{error_message, preferences::WINDOW_LABEL};

    const VK_SHIFT: i32 = 0x10;
    const VK_CONTROL: i32 = 0x11;
    const VK_MENU: i32 = 0x12;
    const VK_ESCAPE: u32 = 0x1B;
    const VK_LWIN: i32 = 0x5B;
    const VK_RWIN: i32 = 0x5C;
    const VK_LSHIFT: u32 = 0xA0;
    const VK_RSHIFT: u32 = 0xA1;
    const VK_LCONTROL: u32 = 0xA2;
    const VK_RCONTROL: u32 = 0xA3;
    const VK_LMENU: u32 = 0xA4;
    const VK_RMENU: u32 = 0xA5;

    const LLKHF_EXTENDED_BIT: u32 = 0x01;
    const LLKHF_INJECTED_BIT: u32 = 0x10;

    static RECORDING_SESSION: AtomicU32 = AtomicU32::new(0);
    static PREFS_HWND: AtomicIsize = AtomicIsize::new(0);
    static HOOK_HANDLE: AtomicIsize = AtomicIsize::new(0);
    static EVENT_TX: OnceLock<Sender<CaptureEvent>> = OnceLock::new();

    enum CaptureEvent {
        Recorded {
            session: u32,
            shortcut: String,
        },
        Modifiers {
            session: u32,
            modifiers: Vec<&'static str>,
        },
        Cancelled {
            session: u32,
        },
        Hint {
            session: u32,
            message: &'static str,
        },
    }

    #[derive(Clone, Serialize)]
    struct RecordedPayload {
        session: u32,
        shortcut: String,
    }

    #[derive(Clone, Serialize)]
    struct ModifiersPayload {
        session: u32,
        modifiers: Vec<&'static str>,
    }

    #[derive(Clone, Serialize)]
    struct CancelledPayload {
        session: u32,
    }

    #[derive(Clone, Serialize)]
    struct HintPayload {
        session: u32,
        message: &'static str,
    }

    fn is_ctrl_vk(vk: u32) -> bool {
        matches!(vk, 0x11 | VK_LCONTROL | VK_RCONTROL)
    }

    fn is_alt_vk(vk: u32) -> bool {
        matches!(vk, 0x12 | VK_LMENU | VK_RMENU)
    }

    fn is_shift_vk(vk: u32) -> bool {
        matches!(vk, 0x10 | VK_LSHIFT | VK_RSHIFT)
    }

    fn is_win_vk(vk: u32) -> bool {
        matches!(vk, 0x5B | 0x5C)
    }

    fn is_modifier_vk(vk: u32) -> bool {
        is_ctrl_vk(vk) || is_alt_vk(vk) || is_shift_vk(vk) || is_win_vk(vk)
    }

    fn key_is_down(vk: i32) -> bool {
        unsafe { (GetAsyncKeyState(vk) as u16) & 0x8000 != 0 }
    }

    fn ensure_dispatcher(app: &AppHandle) {
        EVENT_TX.get_or_init(|| {
            let (tx, rx) = mpsc::channel::<CaptureEvent>();
            let app = app.clone();
            thread::spawn(move || {
                while let Ok(event) = rx.recv() {
                    let target = EventTarget::webview_window(WINDOW_LABEL);
                    match event {
                        CaptureEvent::Recorded { session, shortcut } => {
                            stop(&app);
                            let _ = app.emit_to(
                                target,
                                "beam://shortcut-recorded",
                                RecordedPayload { session, shortcut },
                            );
                        }
                        CaptureEvent::Modifiers { session, modifiers } => {
                            let _ = app.emit_to(
                                target,
                                "beam://shortcut-modifiers",
                                ModifiersPayload { session, modifiers },
                            );
                        }
                        CaptureEvent::Cancelled { session } => {
                            stop(&app);
                            let _ = app.emit_to(
                                target,
                                "beam://shortcut-recording-cancelled",
                                CancelledPayload { session },
                            );
                        }
                        CaptureEvent::Hint { session, message } => {
                            let _ = app.emit_to(
                                target,
                                "beam://shortcut-recording-hint",
                                HintPayload { session, message },
                            );
                        }
                    }
                }
            });
            tx
        });
    }

    unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code < 0 {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let session = RECORDING_SESSION.load(Ordering::Acquire);
        if session == 0 {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let prefs_hwnd = PREFS_HWND.load(Ordering::Acquire);
        let foreground = GetForegroundWindow().0 as isize;
        if prefs_hwnd == 0 || foreground != prefs_hwnd {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let msg = wparam.0 as u32;
        let is_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
        let is_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
        if !is_down && !is_up {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        if (info.flags.0 & LLKHF_INJECTED_BIT) != 0 {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let vk = info.vkCode;
        let extended = (info.flags.0 & LLKHF_EXTENDED_BIT) != 0;

        let ctrl = if is_ctrl_vk(vk) {
            is_down
        } else {
            key_is_down(VK_CONTROL)
        };
        let alt = if is_alt_vk(vk) {
            is_down
        } else {
            key_is_down(VK_MENU)
        };
        let shift = if is_shift_vk(vk) {
            is_down
        } else {
            key_is_down(VK_SHIFT)
        };
        let super_key = if is_win_vk(vk) {
            is_down
        } else {
            key_is_down(VK_LWIN) || key_is_down(VK_RWIN)
        };

        if is_modifier_vk(vk) {
            if let Some(tx) = EVENT_TX.get() {
                let mut modifiers = Vec::with_capacity(4);
                if ctrl {
                    modifiers.push("Ctrl");
                }
                if alt {
                    modifiers.push("Alt");
                }
                if shift {
                    modifiers.push("Shift");
                }
                if super_key {
                    modifiers.push("Win");
                }
                let _ = tx.send(CaptureEvent::Modifiers { session, modifiers });
            }
            // Swallow modifier transitions while recording so Alt/Win never arm the System Menu or Start Menu.
            return LRESULT(1);
        }

        if is_down {
            if vk == VK_ESCAPE && !ctrl && !alt && !shift && !super_key {
                RECORDING_SESSION.store(0, Ordering::Release);
                if let Some(tx) = EVENT_TX.get() {
                    let _ = tx.send(CaptureEvent::Cancelled { session });
                }
                return LRESULT(1);
            }

            if !ctrl && !alt && !super_key {
                if let Some(tx) = EVENT_TX.get() {
                    let _ = tx.send(CaptureEvent::Hint {
                        session,
                        message: "Include a modifier key such as Ctrl, Alt, or Win.",
                    });
                }
                return LRESULT(1);
            }

            if let Some(shortcut) =
                build_windows_shortcut(ctrl, alt, shift, super_key, vk, extended)
            {
                RECORDING_SESSION.store(0, Ordering::Release);
                if let Some(tx) = EVENT_TX.get() {
                    let _ = tx.send(CaptureEvent::Recorded {
                        session,
                        shortcut: shortcut.to_string(),
                    });
                }
                return LRESULT(1);
            }
        }

        // Swallow all keyup/keydown events while recording in the foreground Settings window
        // so Alt+Space, Alt+F4, Win+<key>, etc. never trigger the System Menu or other windows.
        LRESULT(1)
    }

    pub fn start(window: &WebviewWindow, session: u32) -> Result<(), String> {
        let hwnd = window.hwnd().map_err(error_message)?.0 as isize;
        let app = window.app_handle().clone();
        ensure_dispatcher(&app);
        PREFS_HWND.store(hwnd, Ordering::Release);
        RECORDING_SESSION.store(session, Ordering::Release);

        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        window
            .run_on_main_thread(move || {
                let res = if HOOK_HANDLE.load(Ordering::Acquire) != 0 {
                    Ok(())
                } else {
                    unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), None, 0) }
                        .map(|hook| {
                            HOOK_HANDLE.store(hook.0 as isize, Ordering::Release);
                        })
                        .map_err(error_message)
                };
                let _ = tx.send(res);
            })
            .map_err(error_message)?;

        match rx.recv() {
            Ok(Ok(())) => Ok(()),
            Ok(Err(err)) => {
                RECORDING_SESSION.store(0, Ordering::Release);
                Err(err)
            }
            Err(_) => {
                RECORDING_SESSION.store(0, Ordering::Release);
                Err("Could not start shortcut capture.".into())
            }
        }
    }

    pub fn stop(app: &AppHandle) {
        RECORDING_SESSION.store(0, Ordering::Release);
        PREFS_HWND.store(0, Ordering::Release);
        if HOOK_HANDLE.load(Ordering::Acquire) == 0 {
            return;
        }
        let _ = app.run_on_main_thread(|| {
            let raw = HOOK_HANDLE.swap(0, Ordering::AcqRel);
            if raw != 0 {
                unsafe {
                    let _ = UnhookWindowsHookEx(HHOOK(raw as *mut c_void));
                }
            }
        });
    }
}

#[cfg(target_os = "windows")]
pub use platform::{start, stop};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_vk_maps_common_keys_and_alt_space() {
        assert_eq!(windows_vk_to_code(0x20, false), Some(Code::Space));
        assert_eq!(windows_vk_to_code(0x4B, false), Some(Code::KeyK));
        assert_eq!(windows_vk_to_code(0x35, false), Some(Code::Digit5));
        assert_eq!(windows_vk_to_code(0x70, false), Some(Code::F1));
        assert_eq!(windows_vk_to_code(0x26, true), Some(Code::ArrowUp));
        assert_eq!(windows_vk_to_code(0x0D, false), Some(Code::Enter));
        assert_eq!(windows_vk_to_code(0x0D, true), Some(Code::NumpadEnter));
        assert_eq!(windows_vk_to_code(0xFF, false), None);

        let alt_space = build_windows_shortcut(false, true, false, false, 0x20, false)
            .expect("Alt+Space should build a valid Shortcut");
        assert_eq!(alt_space, Shortcut::new(Some(Modifiers::ALT), Code::Space));
        assert!(build_windows_shortcut(false, false, true, false, 0x20, false).is_none());
    }
}
