import { SearchFolders } from "./SearchFolders";
import { searchFolderRows } from "./displayPath";
import beamIcon from "../src-tauri/icons/128x128@2x.png";
import { localCommands } from "./plugins/aliases";
import { AI_CHAT_ID } from "./ai/access";
import { WidgetSettings, widgetMatches } from "./widgets/WidgetSettings";
import { PluginBrowser } from "./PluginSettings";
import { usePlugins } from "./plugins/usePlugins";
import { PluginIcon } from "./PluginIcon";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  Check, CircleAlert, Info, FolderOpen, LayoutGrid, LoaderCircle, Monitor, Plus, Puzzle, RefreshCw, RotateCcw, Search, Settings2, X,
} from "lucide-react";
import { Fragment, useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent } from "react";
import {
  commands,
  type AboutLink,
  type IndexStatus,
  type LauncherHotkey,
  type Preferences,
  type PreferencesSection,
  type SearchFilters,
  type TerminalId,
  type TerminalOption,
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
import { initialIndexStatus } from "./search-client";
import { ShortcutKeys } from "./ShortcutKeys";
import { Button, ConfirmDialog, Switch } from "./ui/controls";
import { matchesSearch, rankingOptions, searchSettings, type FilterKey } from "./settingsSearch";

const sections = [
  { value: "hotkeys", label: "General", icon: Settings2 },
  { value: "appearance", label: "Appearance", icon: Monitor },
  { value: "indexing", label: "Search Scope", icon: FolderOpen },
  { value: "browse_plugins", label: "Plugins", icon: Puzzle },
  { value: "widgets", label: "Widgets", icon: LayoutGrid },
  { value: "about", label: "About", icon: Info },
] as const;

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
  const plugins = usePlugins();
  const [focusPlugin, setFocusPlugin] = useState<string>();
  const [browseVisit, setBrowseVisit] = useState(0);
  const [section, setSection] = useState<PreferencesSection>(settings.section);
  const [toolsVisit, setToolsVisit] = useState(0);
  const moduleId = section === "ai_tools" ? AI_CHAT_ID : typeof section === "object" ? section.plugin : undefined;
  const [widgetBranches, setWidgetBranches] = useState<Record<string, boolean>>({});
  const [navQuery, setNavQuery] = useState("");
  const [recordingTarget, setRecordingTarget] = useState<RecordingTarget | null>(null);
  const [heldModifiers, setHeldModifiers] = useState<string[]>([]);
  const [recordHint, setRecordHint] = useState("");
  const [toast, setToast] = useState<{ label: string; keys?: string[] } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const clearButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkingForUpdates, setCheckingForUpdates] = useState(false);
  const [updateError, setUpdateError] = useState("");
  const [terminals, setTerminals] = useState<TerminalOption[] | null>(null);
  const [terminalDiscoveryError, setTerminalDiscoveryError] = useState("");
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const recordingSession = useRef<RecordingSession>(null);
  const nextSessionId = useRef(0);
  const toastTimer = useRef<number | undefined>(undefined);
  const opacityQueue = useRef<{ pending: number | null; saving: boolean }>({ pending: null, saving: false });
  const searchRef = useRef<HTMLInputElement>(null);

  const recording = recordingTarget !== null;
  const shownOpacity = opacityDraft ?? settings.opacity;

  const matches = useMemo(() => searchSettings(navQuery, mac), [navQuery]);
  const {
    launcherHotkeyItems, showOpenBeam, visibleLauncherHotkeys, showHotkeys, showRanking,
    showOpenAtLogin, showTerminal, showStartup, showTutorial, visibleThemes, showOpacity,
  } = matches;
  const visibleSections = useMemo(() => sections.filter(entry => matches.sections[entry.value] ||
    (entry.value === "widgets" && plugins.settings?.modules.some(module => widgetMatches(module, navQuery)))),
    [matches, plugins.settings, navQuery]);

  const visibleModules = useMemo(() => plugins.settings?.modules.filter((module) =>
    matchesSearch(navQuery, "plugins", module.name, module.description,
      ...module.fields.flatMap((field) => [field.label, field.group]),
      module.alias_group?.alias ?? "",
      ...localCommands(module).flatMap(command => [command.name, command.alias, ...command.shortcuts]),
      ...module.dynamic_commands.flatMap(command => [command.name, command.options.alias]))
  ) ?? [], [plugins.settings, navQuery]);
  const aiChat = visibleModules.find(module => module.id === AI_CHAT_ID);
  const installed = visibleModules.filter(module => module.id !== AI_CHAT_ID);
  const activeModule = visibleModules.find((module) => module.id === moduleId);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => { content.current?.scrollTo(0, 0); }, [section]);
  useEffect(() => {
    if (!navQuery.trim() || visibleModules.length + visibleSections.length !== 1) return;
    if (visibleModules.length && !activeModule) setSection({ plugin: visibleModules[0].id });
    else if (visibleSections.length && visibleSections[0].value !== section) setSection(visibleSections[0].value);
  }, [visibleSections, visibleModules, activeModule, section, navQuery]);

  function updateOpacity(next: number, notifyLabel?: string) {
    const clamped = applyUiOpacity(next);
    setOpacityDraft(clamped);
    setError("");
    opacityQueue.current.pending = clamped;
    if (opacityQueue.current.saving) return;

    opacityQueue.current.saving = true;
    let savedOpacity = settings.opacity;
    void (async () => {
      try {
        while (opacityQueue.current.pending !== null) {
          const target = opacityQueue.current.pending;
          opacityQueue.current.pending = null;
          const updated = await commands.setOpacity(target);
          savedOpacity = updated.opacity;
          if (opacityQueue.current.pending === null) {
            onChange(updated);
            setOpacityDraft(null);
            if (notifyLabel) showToast(notifyLabel);
          }
        }
      } catch (reason) {
        opacityQueue.current.pending = null;
        applyUiOpacity(savedOpacity);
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

  function openCredit(link: AboutLink) {
    setError("");
    void commands.openAboutLink(link).catch(reason => setError(errorMessage(reason)));
  }

  async function checkForUpdates() {
    setCheckingForUpdates(true);
    setUpdateError("");
    try {
      await commands.checkForUpdates();
    } catch {
      setUpdateError("Couldn’t check for updates. Try again in a moment.");
    } finally {
      setCheckingForUpdates(false);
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
          showToast(`${item?.title ?? "Shortcut"} updated`, shown ? formatShortcutParts(shown) : undefined);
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

  function selectSection(next: PreferencesSection, returnTo?: string) {
    setFocusPlugin(returnTo);
    void finishRecording();
    setError("");
    if (next === "browse_plugins") setBrowseVisit(value => value + 1);
    if (next === "ai_tools") setToolsVisit(value => value + 1);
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
  const openPreferencesSection = useEffectEvent((next: PreferencesSection) => {
    setNavQuery("");
    selectSection(next);
  });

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
  const hasCustomShortcuts = settings.configured_shortcut !== null
    || launcherHotkeyItems.some(
      ({ key }) => settings.launcher_shortcuts[key]?.toLowerCase() !== defaultLauncherShortcuts[key]?.toLowerCase(),
    );

  const sectionVisible = !!activeModule || visibleSections.some((entry) => entry.value === section);
  const terminalVisible = sectionVisible && section === "hotkeys" && showTerminal;
  const selectedTerminal = terminals?.find((terminal) => terminal.id === settings.preferred_terminal);

  useEffect(() => {
    if (!terminalVisible) return;
    let request = 0;
    function refreshTerminals() {
      const current = ++request;
      void commands.terminalOptions().then((options) => {
        if (current !== request) return;
        setTerminals(options);
        setTerminalDiscoveryError("");
      }).catch(() => {
        if (current !== request) return;
        setTerminalDiscoveryError("Couldn’t detect installed terminals. Reopen Settings to try again.");
      });
    }
    refreshTerminals();
    window.addEventListener("focus", refreshTerminals);
    return () => {
      ++request;
      window.removeEventListener("focus", refreshTerminals);
    };
  }, [terminalVisible, settings.preferred_terminal]);

  return (
    <main className="preferences">
      <nav className="preferences-nav" aria-label="Settings">
        <label className="preferences-search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={navQuery}
            placeholder="Search settings…"
            aria-label="Search settings"
            onChange={(event) => setNavQuery(event.target.value)}
          />
          {navQuery && (
            <button
              type="button"
              className="preferences-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setNavQuery("");
                searchRef.current?.focus();
              }}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </label>
        <div className="preferences-nav-items">
          {visibleSections.map(({ value, label, icon: Icon }) => (
            <button key={value} type="button" onClick={() => selectSection(value)}
              aria-current={section === value ? "page" : undefined}>
              <Icon size={15} aria-hidden="true" /> {label}
            </button>
          ))}
          {aiChat && (
            <button type="button" onClick={() => selectSection({ plugin: aiChat.id })}
              aria-current={moduleId === aiChat.id ? "page" : undefined}>
              <PluginIcon icon={aiChat.icon} pluginId={aiChat.id} /> {aiChat.name}
            </button>
          )}
          {installed.length > 0 && <h2 className="plugin-nav-label">Installed</h2>}
          {installed.map((module) => (
            <button key={module.id} type="button" onClick={() => selectSection({ plugin: module.id })}
              aria-current={module.id === moduleId ? "page" : undefined}>
              <PluginIcon icon={module.icon} pluginId={module.id} /> {module.name}
            </button>
          ))}
          {!visibleModules.length && visibleSections.length === 0 && (
            <p className="preferences-nav-empty">No matching settings</p>
          )}
        </div>
      </nav>

      <div className="preferences-content" ref={content}>
        {!sectionVisible && !(moduleId && !navQuery.trim()) && (
          <div className="preferences-empty">
            <Search size={18} aria-hidden="true" />
            <p>{visibleSections.length || visibleModules.length
              ? "Choose a matching setting in the sidebar."
              : `No settings match “${navQuery.trim()}”.`}</p>
          </div>
        )}

        {sectionVisible && section === "hotkeys" && (
          <>
            <header className="preferences-header preferences-header-row">
              <h1>General</h1>
              <button
                type="button"
                className="toolbar-button"
                disabled={busy || recording || !hasCustomShortcuts}
                title="Reset all hotkeys to defaults"
                onClick={() =>
                  void run(
                    () => commands.resetAllShortcuts(),
                    () => showToast("Reset all hotkeys to defaults"),
                  )
                }
              >
                <RotateCcw size={13} aria-hidden="true" />
                Reset Hotkeys
              </button>
            </header>

            {showHotkeys && (
              <>
                <h2 className="preferences-section-label preferences-section-label-first">Hotkeys</h2>
                <div className={"preference-card hotkey-card" + (recording ? " is-recording" : "")}>
                  {showOpenBeam && (
                    <div className="hotkey-row">
                      <span className="hotkey-row-title">Open Beam</span>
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
                            <ShortcutKeys keys={formatShortcutParts(settings.active_shortcut)} />
                          ) : (
                            <span className="hotkey-input-placeholder">Record…</span>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                  {visibleLauncherHotkeys.map(({ key, title }) => {
                    const activeValue = settings.launcher_shortcuts[key];
                    const isRowRecording = recordingTarget === key;
                    return (
                      <div key={key} className="hotkey-row">
                        <span className="hotkey-row-title">{title}</span>
                        <div className="hotkey-controls">
                          <button
                            type="button"
                            className={"hotkey-input" + (isRowRecording ? " is-recording" : "")}
                            disabled={busy}
                            title="Click to record a new shortcut"
                            aria-label={activeValue
                              ? `${title} shortcut ${formatShortcut(activeValue)}. Click to record a new shortcut.`
                              : `No ${title} shortcut set. Click to record a shortcut.`}
                            onClick={() => void startRecording(key)}
                          >
                            {isRowRecording ? (
                              <span className="hotkey-input-recording">
                                <span className="record-dot" aria-hidden="true" />
                                Recording…
                              </span>
                            ) : activeValue ? (
                              <ShortcutKeys keys={formatShortcutParts(activeValue)} />
                            ) : (
                              <span className="hotkey-input-placeholder">Record…</span>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {showOpenBeam && unavailableShortcut && (
                    <p className="preference-feedback" role="status">
                      {formatShortcut(unavailableShortcut)} is unavailable. {settings.active_shortcut ? `Using ${formatShortcut(settings.active_shortcut)} for now.` : "No launcher shortcut is active."}
                    </p>
                  )}
                  {showOpenBeam && !settings.active_shortcut && !unavailableShortcut && (
                    <p className="preference-feedback" role="status">No launcher shortcut is active.</p>
                  )}
                </div>
              </>
            )}
            {error && <p className="preferences-error" role="alert">{error}</p>}

            {showRanking && (
              <>
                <h2 className={"preferences-section-label" + (showHotkeys ? "" : " preferences-section-label-first")}>Search Ranking</h2>
                <div className="preference-card">
                  {rankingOptions.map(({ key, label, hint }, index) => (
                    <label key={key} className={index === 0 ? "toggle-row is-first" : "toggle-row"}>
                      <span><strong>{label}</strong><small>{hint}</small></span>
                      <Switch aria-label={label} checked={settings.ranking[key]} disabled={busy || recording}
                        onCheckedChange={value => void run(() => commands.setSearchRanking({ ...settings.ranking, [key]: value }))} />
                    </label>
                  ))}
                  <div className="hotkey-row">
                    <span className="hotkey-row-title">History stays on this device.</span>
                    <Button ref={clearButton} disabled={busy || recording}
                      onClick={() => { setError(""); setConfirmClear(true); }}>Clear search history…</Button>
                  </div>
                </div>
                {confirmClear && (
                  <ConfirmDialog title="Clear search history?" confirmLabel="Clear history"
                    description="Beam will forget opened items and learned search preferences on this device. Your files and search scope will stay the same."
                    busy={busy} error={error} returnFocus={clearButton}
                    onCancel={() => { setConfirmClear(false); setError(""); }}
                    onConfirm={() => void run(() => commands.clearSearchHistory(), () => {
                      setConfirmClear(false);
                      showToast("Search history cleared");
                    })} />
                )}
              </>
            )}

            {showStartup && (
              <>
                <h2 className={"preferences-section-label" + (showHotkeys || showRanking ? "" : " preferences-section-label-first")}>Startup</h2>
                <div className="preference-card">
                  {showOpenAtLogin && (
                    <div className="toggle-row is-first">
                      <span>
                        <strong>Open at login</strong>
                        {!settings.can_set_open_at_login && (
                          <small id="login-hint">Change this setting in the installed Beam app.</small>
                        )}
                      </span>
                      <Switch aria-label="Open at login" checked={settings.open_at_login}
                        aria-describedby={settings.can_set_open_at_login ? undefined : "login-hint"}
                        disabled={!settings.can_set_open_at_login || busy || recording} onCheckedChange={(enabled) => {
                          void run(
                            () => commands.setOpenAtLogin(enabled),
                            () => showToast(enabled ? "Opens at login" : "Won’t open at login"),
                          );
                        }} />
                    </div>
                  )}
                  {showTerminal && (
                    <label className="hotkey-row">
                      <span className="hotkey-row-title">Default terminal</span>
                      <select
                        className="terminal-select"
                        value={settings.preferred_terminal}
                        disabled={busy || recording || (!terminals && !terminalDiscoveryError)}
                        onChange={(event) => {
                          const terminal = event.target.value as TerminalId;
                          void run(() => commands.setPreferredTerminal(terminal));
                        }}
                      >
                        {!terminals && <option value="automatic">Automatic</option>}
                        {!selectedTerminal && settings.preferred_terminal !== "automatic" && (
                          <option value={settings.preferred_terminal} disabled>
                            {terminalDiscoveryError ? "Saved terminal" : "Detecting terminals…"}
                          </option>
                        )}
                        {terminals?.map(({ id, label, available }) => (
                          <option key={id} value={id} disabled={!available}>
                            {available ? label : `${label} (Unavailable)`}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {terminalDiscoveryError && <p className="preference-feedback" role="alert">{terminalDiscoveryError}</p>}
                </div>
              </>
            )}

            {showTutorial && (
              <>
                <h2 className={"preferences-section-label" + (showHotkeys || showRanking || showStartup ? "" : " preferences-section-label-first")}>Help</h2>
                <div className="preference-card">
                  <div className="hotkey-row">
                    <span className="hotkey-row-title">Tutorial</span>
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
                      Show
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {sectionVisible && section === "appearance" && (
          <>
            <header className="preferences-header">
              <h1>Appearance</h1>
            </header>

            {visibleThemes.length > 0 && (
              <fieldset className="theme-fieldset" disabled={busy}>
                <legend className="preferences-section-label preferences-section-label-first">Theme</legend>
                <div className="theme-grid">
                  {visibleThemes.map(({ value, label }) => {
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
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {showOpacity && (
              <>
                <h2 className={"preferences-section-label" + (visibleThemes.length > 0 ? "" : " preferences-section-label-first")}>Opacity</h2>
                <div className="preference-card opacity-card">
                  <div className="opacity-header">
                    <label htmlFor="beam-ui-opacity" className="hotkey-row-title">Launcher opacity</label>
                    <div className="opacity-controls">
                      <output htmlFor="beam-ui-opacity" className="opacity-value">{shownOpacity}%</output>
                      <button
                        type="button"
                        className="hotkey-reset-button"
                        title={`Reset to default opacity (${DEFAULT_OPACITY}%)`}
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
              </>
            )}
            {error && <p className="preferences-error" role="alert">{error}</p>}
          </>
        )}

        {(section === "browse_plugins" || moduleId) && (sectionVisible || !navQuery.trim()) && (
          <PluginBrowser showToast={showToast} key={section === "ai_tools" ? "tools:" + toolsVisit : moduleId ?? "browse:" + browseVisit}
            openTools={section === "ai_tools"} state={plugins} module={activeModule}
            focusId={focusPlugin} browse={section === "browse_plugins"} onBrowse={() => {
              setNavQuery("");
              selectSection("browse_plugins", moduleId);
            }} />
        )}
        {sectionVisible && section === "widgets" && (plugins.settings ?
          <WidgetSettings modules={plugins.settings.modules} busy={plugins.busy} query={navQuery}
            expanded={widgetBranches} setExpanded={setWidgetBranches}
            browse={() => { setNavQuery(""); selectSection("browse_plugins"); }}
            configure={plugin => { setNavQuery(""); selectSection({ plugin }); }}/>
          : <p role="status">{plugins.error || "Loading widgets…"}</p>)}
        {sectionVisible && section === "indexing" && <IndexingPreferences matches={matches.indexing} clearSearch={() => setNavQuery("")} />}
        {sectionVisible && section === "about" && (
          <section className="about-beam" aria-label="About Beam">
            <img src={beamIcon} width={96} height={96} alt="Beam" />
            <p className="about-version">Version {settings.version}</p>
            <Button disabled={checkingForUpdates || recording} onClick={() => void checkForUpdates()}>
              <RefreshCw size={13} className={checkingForUpdates ? "spin" : undefined} />
              {checkingForUpdates ? "Checking…" : "Check for Updates…"}
            </Button>
            {updateError && <p className="preference-feedback" role="alert">{updateError}</p>}
            <p className="about-credit">
              © {new Date().getFullYear()} <button type="button" role="link" onClick={() => openCredit("organization")}>x21labs</button>
              {" by "}<button type="button" role="link" onClick={() => openCredit("author")}>cyborgoat</button>
            </p>
            {error && <p className="preferences-error" role="alert">{error}</p>}
          </section>
        )}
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
          {toast.keys && <ShortcutKeys keys={toast.keys} />}
        </div>
      )}
    </main>
  );
}

function IndexingPreferences({ matches, clearSearch }: {
  matches: ReturnType<typeof searchSettings>["indexing"];
  clearSearch: () => void;
}) {
  const resultTypes = useRef<HTMLHeadingElement>(null);
  const [index, setIndex] = useState(initialIndexStatus);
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

  async function updateIndex(operation: () => Promise<IndexStatus | null | void>, onError: (message: string) => void = setError) {
    setBusy(true);
    setError("");
    try {
      const status = await operation();
      setIndex(status ?? await commands.indexStatus());
      return true;
    } catch (reason) {
      onError(errorMessage(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function saveFilters(next: SearchFilters) {
    return updateIndex(() => commands.setSearchFilters(next));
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
  const StatusIcon = statusTone === "error" ? CircleAlert : statusTone === "indexing" ? LoaderCircle : Check;
  const statusLabel = statusTone === "error" ? "Attention needed"
    : statusTone === "indexing" ? "Indexing…"
    : "Index ready";
  const allFiles = index.filters.search_all_files;
  const folders = searchFolderRows(index.roots, index.filters.applications ? index.application_roots : []);
  const { showOverview, visibleFilters, showCustomExt, showAllFiles, showFolders, showResultTypes } = matches;

  return (
    <>
      <header className="preferences-header">
        <h1>Search Scope</h1>
      </header>

      {showOverview && (
        <div className="preference-card index-overview">
          <div className="index-overview-top">
            <span className="status-pill" role="status">
              <StatusIcon size={13} className={statusTone === "indexing" ? "spin" : undefined} aria-hidden />
              {statusLabel}
            </span>
            <div className="index-overview-actions">
              <button className="toolbar-button" disabled={busy || index.indexing} onClick={() => void updateIndex(commands.refreshIndex)}>
                <RefreshCw size={13} className={index.indexing ? "spin" : undefined} aria-hidden="true" />
                {index.indexing ? "Indexing…" : "Refresh"}
              </button>
            </div>
          </div>

          <dl className="index-stats">
            <div>
              <dd>{folders.length.toLocaleString()}</dd>
              <dt>{folders.length === 1 ? "Search folder" : "Search folders"}</dt>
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
      )}

      {(error || index.error) && <p className="preferences-error" role="alert">{error || index.error}</p>}

      {showFolders && <SearchFolders index={index} folders={folders} busy={busy} update={updateIndex} showTypes={() => {
        clearSearch();
        requestAnimationFrame(() => {
          resultTypes.current?.focus();
          resultTypes.current?.scrollIntoView({ block: "start" });
        });
      }} />}

      {showResultTypes && (
        <>
          <h2 ref={resultTypes} tabIndex={-1} className={"preferences-section-label" + (showOverview || showFolders ? "" : " preferences-section-label-first")}>Result Types</h2>
          <div className="preference-card filters-card">
            {visibleFilters.length > 0 && (
              <div className="filter-grid">
                {visibleFilters.map(({ key, label, fileExtension }) => {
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
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {showCustomExt && (
              <div className={"custom-ext-section" + (allFiles ? " is-dimmed" : "") + (visibleFilters.length > 0 ? "" : " is-first")}>
                <div className="custom-ext-header">
                  <strong>Custom file types</strong>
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
            )}

            {showAllFiles && (
              <div className={"toggle-row" + ((visibleFilters.length > 0 || showCustomExt) ? "" : " is-first")}>
                <span className="hotkey-row-title">Search all file types</span>
                <Switch aria-label="Search all file types" checked={allFiles} disabled={busy}
                  onCheckedChange={(checked) => toggleFilter("search_all_files", checked)} />
              </div>
            )}
          </div>
        </>
      )}

    </>
  );
}
