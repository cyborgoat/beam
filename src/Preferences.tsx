import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Check, Folder, FolderOpen, FolderPlus, Keyboard, Monitor, RefreshCw, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { commands, type Appearance, type IndexStatus, type Preferences, type PreferencesSection } from "./bindings";
import { errorMessage, formatShortcut, mac } from "./preferences-client";

const logoMaskUrl = new URL("../src-tauri/icons/trayTemplate@2x.png", import.meta.url).href;

const sections = [
  { value: "hotkeys", label: "Hotkeys", icon: Keyboard },
  { value: "appearance", label: "Appearance", icon: Monitor },
  { value: "indexing", label: "Indexing", icon: FolderOpen },
] as const;

const themes: { value: Appearance; label: string; description: string }[] = [
  { value: "dark", label: "Dark", description: "Beam’s midnight-blue theme." },
  { value: "light", label: "Light", description: "Cool white surfaces with blue accents." },
  { value: "system", label: "System", description: "Follow your operating system." },
];

const modifierKeys = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);
const browserReservedKeys = new Set(["Unidentified", "Process"]);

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
  armed: ReturnType<typeof commands.setShortcutRecording>;
}

export function PreferencesPanel({ settings, onChange }: PreferencesProps) {
  const [section, setSection] = useState(settings.section);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const recordingSession = useRef<RecordingSession>(null);
  const nextSessionId = useRef(0);

  async function run(action: () => Promise<Preferences>) {
    setBusy(true);
    setError("");
    try {
      onChange(await action());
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
    setRecording(false);
    setBusy(true);
    setError("");
    try {
      await session.armed;
      if (shortcut) onChange(await commands.setLauncherShortcut(shortcut));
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

  async function startRecording() {
    setBusy(true);
    setError("");
    const id = (nextSessionId.current % 0xffffffff) + 1;
    nextSessionId.current = id;
    const session = { id, armed: commands.setShortcutRecording(id) };
    recordingSession.current = session;
    try {
      await session.armed;
      if (recordingSession.current === session) {
        setRecording(true);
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
    if (event.repeat) return;
    const shortcut = shortcutFromEvent(event);
    if (!shortcut) {
      if (!modifierKeys.has(event.key)) setError("Include a modifier such as Alt, Control, or Command.");
      return;
    }

    void finishRecording(shortcut);
  });

  const recordNativeShortcut = useEffectEvent(({ session, shortcut }: { session: number; shortcut: string }) => {
    if (recordingSession.current?.id === session) void finishRecording(shortcut);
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
    const keydown = (event: KeyboardEvent) => recordKey(event);
    const blur = () => cancelRecording();
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("blur", blur);
    return () => {
      active = false;
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("blur", blur);
      void openSection.then((stop) => stop()).catch(() => {});
      void recorded.then((stop) => stop()).catch(() => {});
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

            <div className={"preference-card" + (recording ? " is-recording" : "")}>
              <div className="preference-row">
                <div>
                  <h2>Open Beam</h2>
                  <p>{recording ? "Press your new shortcut. Press Escape to cancel." : "Summon or hide the launcher from any app."}</p>
                </div>
                {settings.active_shortcut && (
                  <kbd className="shortcut-badge">{formatShortcut(settings.active_shortcut)}</kbd>
                )}
              </div>
              <div className="preference-card-footer">
                <button className="primary-button" aria-disabled={busy} onClick={() => {
                  if (!busy) void (recording ? finishRecording() : startRecording());
                }}>
                  {recording ? "Cancel" : "Record shortcut"}
                </button>
                <button className="toolbar-button" disabled={busy || recording} onClick={() => void run(() => commands.setLauncherShortcut(null))}>
                  Reset default
                </button>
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
            <dl className="preference-card shortcut-reference">
              <div><dt>Move between results</dt><dd><kbd>↑</kbd> <kbd>↓</kbd></dd></div>
              <div><dt>Open result</dt><dd><kbd>Enter</kbd></dd></div>
              <div><dt>Show result actions</dt><dd><kbd>{mac ? "⌘ K" : "Ctrl + K"}</kbd></dd></div>
              <div><dt>Dismiss or clear search</dt><dd><kbd>Esc</kbd></dd></div>
            </dl>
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
            {error && <p className="preferences-error" role="alert">{error}</p>}
          </>
        )}

        {section === "indexing" && <IndexingPreferences />}
      </div>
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
    indexing: true,
    app_count: 0,
    file_count: 0,
    error: null,
  });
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

  const statusTone = (error || index.error) ? "error" : index.indexing ? "indexing" : "ready";
  const statusLabel = statusTone === "error" ? "Attention needed"
    : statusTone === "indexing" ? "Indexing…"
    : "Index ready";

  return (
    <>
      <header className="preferences-header">
        <h1>Indexing</h1>
        <p className="preferences-description">Beam searches installed apps along with filenames and paths in your watched folders.</p>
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
            <button className="primary-button" disabled={busy} onClick={() => void updateFolders(commands.chooseFolder)}>
              <FolderPlus size={14} aria-hidden="true" /> Add folder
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

      <h2 className="preferences-section-label">Watched folders</h2>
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
          <p>No folders watched yet. Add a folder to search files alongside your apps.</p>
        </div>
      )}
    </>
  );
}
