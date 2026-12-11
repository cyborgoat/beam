import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Check, Folder, FolderOpen, FolderPlus, Keyboard, Monitor, Plus, RefreshCw, RotateCcw, X } from "lucide-react";
import { Fragment, useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  commands,
  type Appearance,
  type IndexStatus,
  type LauncherHotkey,
  type Preferences,
  type PreferencesSection,
  type SearchFilters,
} from "./bindings";
import {
  applyUiOpacity,
  defaultLauncherShortcuts,
  DEFAULT_OPACITY,
  errorMessage,
  formatShortcut,
  formatShortcutParts,
  mac,
  MAX_OPACITY,
  MIN_OPACITY,
} from "./preferences-client";

const logoMaskUrl = new URL("../src-tauri/icons/trayTemplate@2x.png", import.meta.url).href;

const sections = [
  { value: "hotkeys", label: "Hotkeys", icon: Keyboard },
  { value: "appearance", label: "Appearance", icon: Monitor },
  { value: "indexing", label: "Search Scope", icon: FolderOpen },
] as const;

const defaultFilters: SearchFilters = {
  applications: true,
  folders: true,
  documents: true,
  text: true,
  images: true,
  media: false,
  archives: false,
  search_all_files: false,
  custom_extensions: [],
};

type FilterKey = Exclude<keyof SearchFilters, "custom_extensions" | "search_all_files">;

const filterOptions: { key: FilterKey; label: string; hint: string; fileExtension?: boolean }[] = [
  { key: "applications", label: "Applications", hint: mac ? "macOS apps" : "Start Menu apps" },
  { key: "folders", label: "Folders", hint: "Directories in scope" },
  { key: "documents", label: "Documents", hint: "PDF, Office, Pages, CSV", fileExtension: true },
  { key: "text", label: "Text & Code", hint: "TXT, Markdown, source files", fileExtension: true },
  { key: "images", label: "Images", hint: "PNG, JPG, SVG, WebP, PSD", fileExtension: true },
  { key: "media", label: "Audio & Video", hint: "MP3, WAV, MP4, MOV", fileExtension: true },
  { key: "archives", label: "Archives", hint: "ZIP, TAR, DMG, 7Z, ISO", fileExtension: true },
];

const themes: { value: Appearance; label: string; description: string }[] = [
  { value: "dark", label: "Dark", description: "Beam’s neutral charcoal theme." },
  { value: "light", label: "Light", description: "Clean light surfaces with subtle contrast." },
  { value: "system", label: "System", description: "Follow your operating system." },
];

type RecordingTarget = "global" | LauncherHotkey;

const launcherHotkeyItems: { key: LauncherHotkey; title: string; subtitle: string }[] = [
  { key: "search_web", title: "Search the web", subtitle: "Open query or URL in default browser" },
  { key: "actions", title: "Show Actions panel", subtitle: "Toggle actions for the selected result" },
  {
    key: "reveal",
    title: mac ? "Reveal in Finder" : "Reveal in File Explorer",
    subtitle: mac ? "Show selected item in Finder" : "Show selected item in File Explorer",
  },
  { key: "copy_path", title: "Copy path", subtitle: "Copy selected item’s full path" },
  { key: "dismiss", title: "Dismiss or clear search", subtitle: "Close Actions, clear query, or hide Beam" },
];

const defaultNavigationItems: { title: string; subtitle: string; keys: string[] }[] = [
  { title: "Move between results", subtitle: "Default list navigation", keys: ["↑", "↓"] },
  { title: "Open result", subtitle: "Default launch key", keys: ["↵"] },
];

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

function KbdGroup({ keys, size = "md" }: { keys: string[]; size?: "sm" | "md" | "lg" }) {
  return (
    <span className={"kbd-group" + (size !== "md" ? ` kbd-group-${size}` : "")}>
      {keys.map((key, index) => (
        <Fragment key={`${key}-${index}`}>
          {!mac && index > 0 && <span className="kbd-sep" aria-hidden="true">+</span>}
          <kbd className={"kbd" + (size !== "md" ? ` kbd-${size}` : "")}>{key}</kbd>
        </Fragment>
      ))}
    </span>
  );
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

interface PreferencesProps {
  settings: Preferences;
  onChange: (settings: Preferences) => void;
}

interface RecordingSession {
  id: number;
  target: RecordingTarget;
  armed: ReturnType<typeof commands.setShortcutRecording>;
}

export function PreferencesPanel({ settings, onChange }: PreferencesProps) {
  const [section, setSection] = useState(settings.section);
  const [recordingTarget, setRecordingTarget] = useState<RecordingTarget | null>(null);
  const [heldModifiers, setHeldModifiers] = useState<string[]>([]);
  const [recordHint, setRecordHint] = useState("");
  const [toast, setToast] = useState<{ label: string; keys?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const recordingSession = useRef<RecordingSession>(null);
  const nextSessionId = useRef(0);
  const toastTimer = useRef<number | undefined>(undefined);
  const opacityQueue = useRef<{ pending: number | null; saving: boolean }>({ pending: null, saving: false });

  const recording = recordingTarget !== null;
  const shownOpacity = opacityDraft ?? settings.opacity;

  function updateOpacity(next: number, notifyLabel?: string) {
    const clamped = Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(next)));
    setOpacityDraft(clamped);
    applyUiOpacity(clamped);
    setError("");
    opacityQueue.current.pending = clamped;
    if (opacityQueue.current.saving) return;

    opacityQueue.current.saving = true;
    void (async () => {
      try {
        while (opacityQueue.current.pending !== null) {
          const target = opacityQueue.current.pending;
          opacityQueue.current.pending = null;
          const updated = await commands.setOpacity(target);
          if (opacityQueue.current.pending === null) {
            onChange(updated);
            setOpacityDraft(null);
            if (notifyLabel) showToast(notifyLabel);
          }
        }
      } catch (reason) {
        setOpacityDraft(null);
        setError(errorMessage(reason));
      } finally {
        opacityQueue.current.saving = false;
      }
    })();
  }

  function showToast(label: string, keys?: string[]) {
    setToast({ label, keys });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  async function run(action: () => Promise<Preferences>, onSuccess?: (updated: Preferences) => void) {
    setBusy(true);
    setError("");
    try {
      const updated = await action();
      onChange(updated);
      onSuccess?.(updated);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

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
          showToast("Shortcut updated", formatShortcutParts(shown));
        } else {
          const action = session.target;
          const updated = await commands.setLauncherActionShortcut(action, shortcut);
          onChange(updated);
          const shown = updated.launcher_shortcuts[action];
          const item = launcherHotkeyItems.find((entry) => entry.key === action);
          showToast(`${item?.title ?? "Shortcut"} updated`, formatShortcutParts(shown));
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

  function selectSection(next: PreferencesSection) {
    void finishRecording();
    setError("");
    setSection(next);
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
            ? "Include a modifier key such as ⌘, ⌥, or ⌃."
            : "Include a modifier key such as Ctrl, Alt, or Win.",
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
  const openPreferencesSection = useEffectEvent(selectSection);

  useEffect(() => {
    let active = true;
    const nativeWindow = getCurrentWebviewWindow();
    const openSection = listen<PreferencesSection>("beam://preferences-section", ({ payload }) => {
      if (active) openPreferencesSection(payload);
    });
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
      void openSection.then((stop) => stop()).catch(() => {});
      void recorded.then((stop) => stop()).catch(() => {});
      void modifiers.then((stop) => stop()).catch(() => {});
      void cancelled.then((stop) => stop()).catch(() => {});
      void hint.then((stop) => stop()).catch(() => {});
    };
  }, []);

  const unavailableShortcut = settings.active_shortcut !== settings.configured_shortcut
    ? settings.configured_shortcut
    : null;

  return (
    <main className="preferences">
      <nav className="preferences-nav" aria-label="Preferences">
        <div className="preferences-brand">
          <span
            className="preferences-brand-glyph"
            aria-hidden="true"
            style={{
              WebkitMaskImage: `url(${logoMaskUrl})`,
              maskImage: `url(${logoMaskUrl})`,
            }}
          />
          <span>Beam</span>
        </div>
        <div className="preferences-nav-items">
          {sections.map(({ value, label, icon: Icon }) => (
            <button key={value} type="button" onClick={() => selectSection(value)}
              aria-current={section === value ? "page" : undefined}>
              <Icon size={16} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      </nav>

      <div className="preferences-content">
        {section === "hotkeys" && (
          <>
            <header className="preferences-header">
              <h1>Hotkeys</h1>
              <p className="preferences-description">Configure how you summon and navigate Beam.</p>
            </header>

            <h2 className="preferences-section-label preferences-section-label-first">Global</h2>
            <div className={"preference-card hotkey-card" + (recordingTarget === "global" ? " is-recording" : "")}>
              <div className="hotkey-row">
                <div className="hotkey-row-meta">
                  <span className="hotkey-row-title">Open Beam</span>
                  <span className="hotkey-row-subtitle">Summon from anywhere</span>
                </div>
                <div className="hotkey-controls">
                  <button
                    type="button"
                    className={"hotkey-input" + (recordingTarget === "global" ? " is-recording" : "")}
                    disabled={busy}
                    title="Click to record a new shortcut"
                    aria-label={
                      settings.active_shortcut
                        ? `Open Beam shortcut ${formatShortcut(settings.active_shortcut)}. Click to record a new shortcut.`
                        : "No Open Beam shortcut set. Click to record a shortcut."
                    }
                    onClick={() => void startRecording("global")}
                  >
                    {recordingTarget === "global" ? (
                      <span className="hotkey-input-recording">
                        <span className="record-dot" aria-hidden="true" />
                        Recording…
                      </span>
                    ) : settings.active_shortcut ? (
                      <KbdGroup keys={formatShortcutParts(settings.active_shortcut)} size="sm" />
                    ) : (
                      <span className="hotkey-input-placeholder">Record…</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="hotkey-reset-button"
                    title="Reset to default shortcut"
                    aria-label="Reset to default shortcut"
                    disabled={busy || recording}
                    onClick={() =>
                      void run(
                        () => commands.setLauncherShortcut(null),
                        (updated) =>
                          showToast(
                            "Reset to default",
                            updated.active_shortcut ? formatShortcutParts(updated.active_shortcut) : undefined,
                          ),
                      )
                    }
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
              {unavailableShortcut && (
                <p className="preference-feedback" role="status">
                  {formatShortcut(unavailableShortcut)} is unavailable. {settings.active_shortcut ? `Using ${formatShortcut(settings.active_shortcut)} for now.` : "No launcher shortcut is active."}
                </p>
              )}
              {!settings.active_shortcut && !unavailableShortcut && (
                <p className="preference-feedback" role="status">No launcher shortcut is active.</p>
              )}
            </div>
            {error && <p className="preferences-error" role="alert">{error}</p>}

            <h2 className="preferences-section-label">In the launcher</h2>
            <div className={"preference-card hotkey-card" + (recording && recordingTarget !== "global" ? " is-recording" : "")}>
              {launcherHotkeyItems.map(({ key, title, subtitle }) => {
                const activeValue = settings.launcher_shortcuts[key];
                const defaultValue = defaultLauncherShortcuts[key];
                const isRowRecording = recordingTarget === key;
                const isDefault = activeValue.toLowerCase() === defaultValue.toLowerCase();
                return (
                  <div key={key} className="hotkey-row">
                    <div className="hotkey-row-meta">
                      <span className="hotkey-row-title">{title}</span>
                      <span className="hotkey-row-subtitle">{subtitle}</span>
                    </div>
                    <div className="hotkey-controls">
                      <button
                        type="button"
                        className={"hotkey-input" + (isRowRecording ? " is-recording" : "")}
                        disabled={busy}
                        title="Click to record a new shortcut"
                        aria-label={`${title} shortcut ${formatShortcut(activeValue)}. Click to record a new shortcut.`}
                        onClick={() => void startRecording(key)}
                      >
                        {isRowRecording ? (
                          <span className="hotkey-input-recording">
                            <span className="record-dot" aria-hidden="true" />
                            Recording…
                          </span>
                        ) : (
                          <KbdGroup keys={formatShortcutParts(activeValue)} size="sm" />
                        )}
                      </button>
                      <button
                        type="button"
                        className="hotkey-reset-button"
                        title={`Reset ${title} to default`}
                        aria-label={`Reset ${title} to default shortcut`}
                        disabled={busy || recording || isDefault}
                        onClick={() =>
                          void run(
                            () => commands.setLauncherActionShortcut(key, null),
                            (updated) =>
                              showToast(
                                `Reset ${title}`,
                                formatShortcutParts(updated.launcher_shortcuts[key]),
                              ),
                          )
                        }
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {defaultNavigationItems.map(({ title, subtitle, keys }) => (
                <div key={title} className="hotkey-row hotkey-row-static">
                  <div className="hotkey-row-meta">
                    <span className="hotkey-row-title">{title}</span>
                    <span className="hotkey-row-subtitle">{subtitle}</span>
                  </div>
                  <div className="hotkey-static-controls">
                    <KbdGroup keys={keys} size="sm" />
                  </div>
                </div>
              ))}
            </div>

            <h2 className="preferences-section-label">Tutorial</h2>
            <div className="preference-card tutorial-replay-card">
              <div className="hotkey-row">
                <div className="hotkey-row-meta">
                  <span className="hotkey-row-title">First-run guide</span>
                  <span className="hotkey-row-subtitle">Replay the short walkthrough in the launcher</span>
                </div>
                <button
                  type="button"
                  className="toolbar-button"
                  disabled={busy || recording}
                  onClick={() =>
                    void run(
                      () => commands.restartTutorial(),
                      () => showToast("Opened tutorial"),
                    )
                  }
                >
                  Show tutorial
                </button>
              </div>
            </div>
          </>
        )}

        {section === "appearance" && (
          <>
            <header className="preferences-header">
              <h1>Appearance</h1>
              <p className="preferences-description">Choose how Beam adapts to your workspace.</p>
            </header>

            <fieldset className="theme-fieldset" disabled={busy}>
              <legend className="preferences-section-label">Theme</legend>
              <div className="theme-grid">
                {themes.map(({ value, label, description }) => {
                  const selected = settings.appearance === value;
                  return (
                    <label key={value} className={"theme-card" + (selected ? " is-selected" : "")}>
                      <input className="sr-only" type="radio" name="appearance" value={value} checked={selected}
                        onChange={() => void run(() => commands.setAppearance(value))} />
                      <span className={"theme-preview theme-preview-" + value} aria-hidden="true">
                        <span className="theme-preview-bar">
                          <span className="theme-preview-dot" />
                          <span className="theme-preview-line" />
                        </span>
                      </span>
                      <span className="theme-card-meta">
                        <span className="theme-card-title">
                          <strong>{label}</strong>
                          {selected && <Check size={14} className="theme-check" aria-hidden="true" />}
                        </span>
                        <small>{description}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <h2 className="preferences-section-label">Transparency</h2>
            <div className="preference-card opacity-card">
              <div className="opacity-header">
                <div className="hotkey-row-meta">
                  <label htmlFor="beam-ui-opacity" className="hotkey-row-title">Launcher opacity</label>
                  <span className="hotkey-row-subtitle">Adjust background translucency for the search bar and Actions menu</span>
                </div>
                <div className="opacity-controls">
                  <output htmlFor="beam-ui-opacity" className="opacity-value">{shownOpacity}%</output>
                  <button
                    type="button"
                    className="hotkey-reset-button"
                    title="Reset to default opacity (85%)"
                    aria-label="Reset to default opacity"
                    disabled={busy || shownOpacity === DEFAULT_OPACITY}
                    onClick={() => updateOpacity(DEFAULT_OPACITY, `Reset opacity to ${DEFAULT_OPACITY}%`)}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="opacity-preview" aria-hidden="true">
                <div className="opacity-preview-shell">
                  <span className="theme-preview-dot" />
                  <span className="opacity-preview-text">Search apps, files, and folders…</span>
                  <span className="opacity-preview-badge">{shownOpacity}%</span>
                </div>
              </div>

              <div className="opacity-slider-wrap">
                <input
                  id="beam-ui-opacity"
                  type="range"
                  className="opacity-slider"
                  min={MIN_OPACITY}
                  max={MAX_OPACITY}
                  step={1}
                  value={shownOpacity}
                  disabled={busy}
                  onChange={(event) => updateOpacity(Number(event.target.value))}
                />
                <div className="opacity-scale" aria-hidden="true">
                  <span>Translucent ({MIN_OPACITY}%)</span>
                  <span>Default ({DEFAULT_OPACITY}%)</span>
                  <span>Solid ({MAX_OPACITY}%)</span>
                </div>
              </div>
            </div>
            {error && <p className="preferences-error" role="alert">{error}</p>}
          </>
        )}

        {section === "indexing" && <IndexingPreferences />}
      </div>

      {recording && (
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
                Recording
              </span>
              <span className="record-dialog-target">
                {recordingTarget === "global"
                  ? "Open Beam"
                  : launcherHotkeyItems.find((item) => item.key === recordingTarget)?.title ?? "Shortcut"}
              </span>
            </div>
            <h2 id="record-dialog-title">Press your new shortcut</h2>
            <p id="record-dialog-desc">
              {mac
                ? "Hold a modifier like ⌘, ⌥, or ⌃ together with a key."
                : "Hold a modifier like Ctrl, Alt, or Win together with a key."}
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
                  <kbd className="kbd kbd-lg kbd-pending">Key</kbd>
                </span>
              ) : (
                <span className="record-dialog-waiting">Waiting for keystroke…</span>
              )}
            </div>
            {recordHint && <p className="record-dialog-hint" role="alert">{recordHint}</p>}
            <div className="record-dialog-footer">
              <span className="record-dialog-esc">
                Press <kbd className="kbd kbd-sm">Esc</kbd> to cancel
              </span>
              <button type="button" className="toolbar-button" onClick={() => void finishRecording()}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="preferences-toast" role="status" aria-live="polite">
          <Check size={14} className="preferences-toast-icon" aria-hidden="true" />
          <span>{toast.label}</span>
          {toast.keys && <KbdGroup keys={toast.keys} size="sm" />}
        </div>
      )}
    </main>
  );
}

function splitFolderPath(path: string): { name: string; parent: string } {
  const trimmed = path.replace(/[\\/]+$/, "");
  const separator = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (separator < 0) return { name: trimmed || path, parent: "" };
  const name = trimmed.slice(separator + 1) || path;
  const parent = trimmed.slice(0, separator) || "/";
  return { name, parent };
}

function IndexingPreferences() {
  const [index, setIndex] = useState<IndexStatus>({
    roots: [],
    application_roots: [],
    indexing: true,
    app_count: 0,
    file_count: 0,
    filters: defaultFilters,
    error: null,
  });
  const [extensionDraft, setExtensionDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let version = 0;
    const update = () => {
      const request = ++version;
      void commands.indexStatus().then((status) => {
        if (active && request === version) setIndex(status);
      }).catch((reason: unknown) => {
        if (active) setError(errorMessage(reason));
      });
    };
    const subscription = listen("launcher://index-updated", update);
    void subscription.then(() => { if (active) update(); }).catch((reason: unknown) => {
      if (active) setError(errorMessage(reason));
    });
    return () => {
      active = false;
      void subscription.then((stop) => stop()).catch(() => {});
    };
  }, []);

  async function updateFolders(operation: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await operation();
      setIndex(await commands.indexStatus());
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveFilters(next: SearchFilters) {
    setBusy(true);
    setError("");
    try {
      setIndex(await commands.setSearchFilters(next));
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  function toggleFilter(key: FilterKey | "search_all_files", checked: boolean) {
    void saveFilters({ ...index.filters, [key]: checked });
  }

  function addCustomExtensions(event: FormEvent) {
    event.preventDefault();
    const raw = extensionDraft.trim();
    if (!raw || busy) return;
    setExtensionDraft("");
    void saveFilters({
      ...index.filters,
      custom_extensions: [...index.filters.custom_extensions, raw],
    });
  }

  function removeCustomExtension(extension: string) {
    void saveFilters({
      ...index.filters,
      custom_extensions: index.filters.custom_extensions.filter((item) => item !== extension),
    });
  }

  const statusTone = (error || index.error) ? "error" : index.indexing ? "indexing" : "ready";
  const statusLabel = statusTone === "error" ? "Attention needed"
    : statusTone === "indexing" ? "Indexing…"
    : "Index ready";
  const allFiles = index.filters.search_all_files;

  return (
    <>
      <header className="preferences-header">
        <h1>Search Scope</h1>
        <p className="preferences-description">Choose which file types and folders Beam includes in search results.</p>
      </header>

      <div className="preference-card index-overview">
        <div className="index-overview-top">
          <span className={"status-pill status-" + statusTone} role="status">
            <span className="status-dot" aria-hidden="true" />
            {statusLabel}
          </span>
          <div className="index-overview-actions">
            <button className="toolbar-button" disabled={busy || index.indexing} onClick={() => void updateFolders(commands.refreshIndex)}>
              <RefreshCw size={13} className={index.indexing ? "spin" : undefined} aria-hidden="true" />
              {index.indexing ? "Indexing…" : "Refresh"}
            </button>
          </div>
        </div>

        <dl className="index-stats">
          <div>
            <dd>{index.roots.length.toLocaleString()}</dd>
            <dt>{index.roots.length === 1 ? "Watched folder" : "Watched folders"}</dt>
          </div>
          <div>
            <dd>{index.app_count.toLocaleString()}</dd>
            <dt>{index.app_count === 1 ? "App" : "Apps"}</dt>
          </div>
          <div>
            <dd>{index.file_count.toLocaleString()}</dd>
            <dt>Files &amp; folders</dt>
          </div>
        </dl>
      </div>

      {(error || index.error) && <p className="preferences-error" role="alert">{error || index.error}</p>}

      <h2 className="preferences-section-label">Result types</h2>
      <div className="preference-card filters-card">
        <div className="filter-grid">
          {filterOptions.map(({ key, label, hint, fileExtension }) => {
            const dimmed = Boolean(fileExtension && allFiles);
            const checked = dimmed ? true : index.filters[key];
            return (
              <label key={key} className={"filter-option" + (dimmed ? " is-dimmed" : "")}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={busy || dimmed}
                  onChange={(event) => toggleFilter(key, event.target.checked)}
                />
                <span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
              </label>
            );
          })}
        </div>

        <div className={"custom-ext-section" + (allFiles ? " is-dimmed" : "")}>
          <div className="custom-ext-header">
            <strong>Custom file types</strong>
            <small>Include extra extensions (e.g. sketch, blend, drawio)</small>
          </div>
          {index.filters.custom_extensions.length > 0 && (
            <div className="custom-ext-chips">
              {index.filters.custom_extensions.map((ext) => (
                <span key={ext} className="custom-ext-chip">
                  .{ext}
                  <button
                    type="button"
                    disabled={busy || allFiles}
                    aria-label={"Remove ." + ext}
                    onClick={() => removeCustomExtension(ext)}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <form className="custom-ext-form" onSubmit={addCustomExtensions}>
            <input
              type="text"
              value={extensionDraft}
              disabled={busy || allFiles}
              placeholder="Add extensions, e.g. sketch, blend"
              aria-label="Custom file extensions"
              onChange={(event) => setExtensionDraft(event.target.value)}
            />
            <button className="toolbar-button" type="submit" disabled={busy || allFiles || !extensionDraft.trim()}>
              <Plus size={13} aria-hidden="true" /> Add
            </button>
          </form>
        </div>

        <label className="toggle-row">
          <span>
            <strong>Search all file types</strong>
            <small>Include every file extension in your watched folders; may add noise to results.</small>
          </span>
          <span className="toggle-switch">
            <input
              type="checkbox"
              role="switch"
              checked={allFiles}
              disabled={busy}
              onChange={(event) => toggleFilter("search_all_files", event.target.checked)}
            />
            <span className="toggle-track" aria-hidden="true" />
          </span>
        </label>
      </div>

      <div className="scope-section-header">
        <h2 className="preferences-section-label">Watched folders</h2>
        <div className="scope-section-actions">
          <button className="toolbar-button" disabled={busy} onClick={() => void updateFolders(commands.resetSearchScope)}>
            <RotateCcw size={13} aria-hidden="true" /> Reset defaults
          </button>
          <button className="primary-button" disabled={busy} onClick={() => void updateFolders(commands.chooseFolder)}>
            <FolderPlus size={14} aria-hidden="true" /> Add folder
          </button>
        </div>
      </div>

      {index.roots.length ? (
        <ul className="preference-card folder-list">
          {index.roots.map((path) => {
            const { name, parent } = splitFolderPath(path);
            return (
              <li key={path}>
                <span className="item-icon folder"><Folder size={16} aria-hidden="true" /></span>
                <span className="folder-meta" title={path}>
                  <strong>{name}</strong>
                  {parent && <small>{parent}</small>}
                </span>
                <button className="icon-button" disabled={busy} aria-label={"Remove " + path}
                  onClick={() => void updateFolders(() => commands.removeFolder(path))}><X size={15} aria-hidden="true" /></button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="preference-card folders-empty">
          <FolderOpen size={20} aria-hidden="true" />
          <p>No folders watched yet. Add a folder or reset defaults to search files alongside your apps.</p>
        </div>
      )}

      {index.filters.applications && index.application_roots.length > 0 && (
        <p className="scope-apps-note">
          Applications are automatically scanned from {index.application_roots.join(" · ")}.
        </p>
      )}
    </>
  );
}
