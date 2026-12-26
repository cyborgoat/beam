import { t } from "../i18n.ts";
import { Fragment, useEffect, useEffectEvent, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { commands, type LauncherHotkey, type Preferences } from "../bindings";
import { errorMessage, formatShortcutParts, mac } from "../preferences-client";
import type { searchSettings } from "../settingsSearch";

type RecordingTarget = "global" | LauncherHotkey;

const modifierKeys = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);
const browserReservedKeys = new Set(["Unidentified", "Process"]);

function modifiersFromEvent(event: KeyboardEvent): string[] {
  const active: string[] = [];
  if (event.ctrlKey) active.push(mac ? "⌃" : "Ctrl");
  if (event.altKey) active.push(mac ? "⌥" : "Alt");
  if (event.shiftKey) active.push(mac ? "⇧" : "Shift");
  if (event.metaKey) active.push(mac ? "⌘" : "Win");
  return active;
}

function shortcutFromEvent(event: KeyboardEvent): string | undefined {
  if (modifierKeys.has(event.key) || browserReservedKeys.has(event.key) || !event.code) return;
  if (!event.ctrlKey && !event.altKey && !event.metaKey) return;
  return [
    event.ctrlKey && "control",
    event.altKey && "alt",
    event.shiftKey && "shift",
    event.metaKey && "super",
    event.code,
  ].filter(Boolean).join("+");
}

interface RecordingSession {
  id: number;
  target: RecordingTarget;
  armed: ReturnType<typeof commands.setShortcutRecording>;
}

export function useShortcutRecording({ busy, setBusy, setError, onChange, showToast, launcherHotkeyItems }: {
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (message: string) => void;
  onChange: (settings: Preferences) => void;
  showToast: (message: string, keys?: string[]) => void;
  launcherHotkeyItems: ReturnType<typeof searchSettings>["launcherHotkeyItems"];
}) {
  const [recordingTarget, setRecordingTarget] = useState<RecordingTarget | null>(null);
  const [heldModifiers, setHeldModifiers] = useState<string[]>([]);
  const [recordHint, setRecordHint] = useState("");
  const recordingSession = useRef<RecordingSession>(null);
  const nextSessionId = useRef(0);
  const recording = recordingTarget !== null;

  async function finishRecording(shortcut?: string) {
    const session = recordingSession.current;
    if (!session) return;
    recordingSession.current = null;
    setRecordingTarget(null);
    setHeldModifiers([]);
    setRecordHint("");
    setBusy(true);
    setError("");
    try {
      await session.armed;
      if (shortcut) {
        if (session.target === "global") {
          const updated = await commands.setLauncherShortcut(shortcut);
          onChange(updated);
          const shown = updated.active_shortcut ?? shortcut;
          showToast(t("Shortcut updated"), formatShortcutParts(shown));
        } else {
          const action = session.target;
          const updated = await commands.setLauncherActionShortcut(action, shortcut);
          onChange(updated);
          const shown = updated.launcher_shortcuts[action];
          const item = launcherHotkeyItems.find((entry) => entry.key === action);
          showToast(item ? t("{0} shortcut updated", item.title) : t("Shortcut updated"), formatShortcutParts(shown));
        }
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      try {
        await commands.setShortcutRecording(null);
      } catch (reason) {
        setError(errorMessage(reason));
      }
      setBusy(false);
    }
  }

  async function startRecording(target: RecordingTarget) {
    if (busy || recording) return;
    setBusy(true);
    setError("");
    setRecordHint("");
    setHeldModifiers([]);
    const id = (nextSessionId.current % 0xffffffff) + 1;
    nextSessionId.current = id;
    const session = { id, target, armed: commands.setShortcutRecording(id) };
    recordingSession.current = session;
    try {
      await session.armed;
      if (recordingSession.current === session) {
        setRecordingTarget(target);
        setBusy(false);
      }
    } catch (reason) {
      if (recordingSession.current === session) {
        recordingSession.current = null;
        setBusy(false);
        setError(errorMessage(reason));
      }
    }
  }

  const recordKey = useEffectEvent((event: KeyboardEvent) => {
    if (!recording || !recordingSession.current || event.isComposing) return;
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();

    if (event.key === "Escape") {
      void finishRecording();
      return;
    }

    setHeldModifiers(modifiersFromEvent(event));

    if (event.repeat) return;
    const shortcut = shortcutFromEvent(event);
    if (!shortcut) {
      if (!modifierKeys.has(event.key)) {
        setRecordHint(
          mac
            ? t("Include a modifier key such as ⌘, ⌥, or ⌃.")
            : t("Include a modifier key such as Ctrl, Alt, or Win."),
        );
      } else {
        setRecordHint("");
      }
      return;
    }

    void finishRecording(shortcut);
  });

  const releaseKey = useEffectEvent((event: KeyboardEvent) => {
    if (!recording || !recordingSession.current) return;
    setHeldModifiers(modifiersFromEvent(event));
  });

  const recordNativeShortcut = useEffectEvent(({ session, shortcut }: { session: number; shortcut: string }) => {
    if (recordingSession.current?.id === session) void finishRecording(shortcut);
  });

  const recordNativeModifiers = useEffectEvent(({ session, modifiers }: { session: number; modifiers: string[] }) => {
    if (recordingSession.current?.id === session) {
      setHeldModifiers(modifiers);
      if (modifiers.length > 0) setRecordHint("");
    }
  });

  const recordNativeCancelled = useEffectEvent(({ session }: { session: number }) => {
    if (recordingSession.current?.id === session) void finishRecording();
  });

  const recordNativeHint = useEffectEvent(({ session, message }: { session: number; message: string }) => {
    if (recordingSession.current?.id === session) setRecordHint(message);
  });

  const cancelRecording = useEffectEvent(() => void finishRecording());

  useEffect(() => {
    let active = true;
    const nativeWindow = getCurrentWebviewWindow();
    const recorded = nativeWindow.listen<{ session: number; shortcut: string }>("beam://shortcut-recorded", ({ payload }) => {
      if (active) recordNativeShortcut(payload);
    });
    const modifiers = nativeWindow.listen<{ session: number; modifiers: string[] }>("beam://shortcut-modifiers", ({ payload }) => {
      if (active) recordNativeModifiers(payload);
    });
    const cancelled = nativeWindow.listen<{ session: number }>("beam://shortcut-recording-cancelled", ({ payload }) => {
      if (active) recordNativeCancelled(payload);
    });
    const hint = nativeWindow.listen<{ session: number; message: string }>("beam://shortcut-recording-hint", ({ payload }) => {
      if (active) recordNativeHint(payload);
    });
    const keydown = (event: KeyboardEvent) => recordKey(event);
    const keyup = (event: KeyboardEvent) => releaseKey(event);
    const blur = () => cancelRecording();
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("blur", blur);
    return () => {
      active = false;
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("keyup", keyup, true);
      window.removeEventListener("blur", blur);
      void recorded.then((stop) => stop()).catch(() => {});
      void modifiers.then((stop) => stop()).catch(() => {});
      void cancelled.then((stop) => stop()).catch(() => {});
      void hint.then((stop) => stop()).catch(() => {});
    };
  }, []);

  const dialog = recording && (
    <div
      className="record-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) void finishRecording();
      }}
    >
      <div
        className="record-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-dialog-title"
        aria-describedby="record-dialog-desc"
      >
        <div className="record-dialog-header">
          <span className="record-pill">
            <span className="record-dot" aria-hidden="true" />
            {t("Recording")} </span>
          <span className="record-dialog-target">
            {recordingTarget === "global"
              ? t("Open Beam")
              : launcherHotkeyItems.find((item) => item.key === recordingTarget)?.title ?? t("Shortcut")}
          </span>
        </div>
        <h2 id="record-dialog-title">{t("Press your new shortcut")}</h2>
        <p id="record-dialog-desc">
          {mac
            ? t("Hold a modifier like ⌘, ⌥, or ⌃ together with a key.")
            : t("Hold a modifier like Ctrl, Alt, or Win together with a key.")}
        </p>
        <div className="record-dialog-stage" aria-live="polite">
          {heldModifiers.length > 0 ? (
            <span className="kbd-group kbd-group-lg">
              {heldModifiers.map((mod, idx) => (
                <Fragment key={`${mod}-${idx}`}>
                  {!mac && idx > 0 && <span className="kbd-sep" aria-hidden="true">+</span>}
                  <kbd className="kbd kbd-lg kbd-active">{mod}</kbd>
                </Fragment>
              ))}
              {!mac && <span className="kbd-sep" aria-hidden="true">+</span>}
              <kbd className="kbd kbd-lg kbd-pending">{t("Key")}</kbd>
            </span>
          ) : (
            <span className="record-dialog-waiting">{t("Waiting for keystroke…")}</span>
          )}
        </div>
        {recordHint && <p className="record-dialog-hint" role="alert">{recordHint}</p>}
        <div className="record-dialog-footer">
          <span className="record-dialog-esc">
            {t("Press")} <kbd className="kbd kbd-sm">Esc</kbd> {t("to cancel")} </span>
          <button type="button" className="toolbar-button" onClick={() => void finishRecording()}>
            {t("Cancel")} </button>
        </div>
      </div>
    </div>
  );
  return { startRecording, finishRecording, recording, recordingTarget, dialog };
}
