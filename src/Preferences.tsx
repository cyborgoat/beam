import { localCommands } from "./plugins/aliases";
import { AI_CHAT_ID } from "./ai/access";
import { WidgetSettings, widgetMatches } from "./widgets/WidgetSettings";
import { PluginBrowser } from "./PluginSettings";
import { usePlugins } from "./plugins/usePlugins";
import { PluginIcon } from "./PluginIcon";
import { listen } from "@tauri-apps/api/event";
import { Check, Info, FolderOpen, LayoutGrid, Monitor, Puzzle, Search, Settings2, X } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { commands, type Preferences, type PreferencesSection } from "./bindings";
import { applyUiOpacity, errorMessage, mac } from "./preferences-client";
import { ShortcutKeys } from "./ShortcutKeys";
import { matchesSearch, searchSettings } from "./settingsSearch";
import { GeneralPreferences } from "./preferences/GeneralPreferences";
import { AppearancePreferences } from "./preferences/AppearancePreferences";
import { AboutPreferences } from "./preferences/AboutPreferences";
import { IndexingPreferences } from "./preferences/IndexingPreferences";
import { useShortcutRecording } from "./preferences/useShortcutRecording";

const sections = [
  { value: "hotkeys", label: "General", icon: Settings2 },
  { value: "appearance", label: "Appearance", icon: Monitor },
  { value: "indexing", label: "Search Scope", icon: FolderOpen },
  { value: "browse_plugins", label: "Plugins", icon: Puzzle },
  { value: "widgets", label: "Widgets", icon: LayoutGrid },
  { value: "about", label: "About", icon: Info },
] as const;

interface PreferencesProps {
  settings: Preferences;
  onChange: (settings: Preferences) => void;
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
  const [toast, setToast] = useState<{ label: string; keys?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const opacityQueue = useRef<{ pending: number | null; saving: boolean }>({ pending: null, saving: false });
  const searchRef = useRef<HTMLInputElement>(null);

  const shownOpacity = opacityDraft ?? settings.opacity;

  const matches = useMemo(() => searchSettings(navQuery, mac), [navQuery]);
  const shortcuts = useShortcutRecording({
    busy, setBusy, setError, onChange, showToast, launcherHotkeyItems: matches.launcherHotkeyItems,
  });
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

  function selectSection(next: PreferencesSection, returnTo?: string) {
    setFocusPlugin(returnTo);
    void shortcuts.finishRecording();
    setError("");
    if (next === "browse_plugins") setBrowseVisit(value => value + 1);
    if (next === "ai_tools") setToolsVisit(value => value + 1);
    setSection(next);
  }

  const openPreferencesSection = useEffectEvent((next: PreferencesSection) => {
    setNavQuery("");
    selectSection(next);
  });

  useEffect(() => {
    let active = true;
    const openSection = listen<PreferencesSection>("beam://preferences-section", ({ payload }) => {
      if (active) openPreferencesSection(payload);
    });
    return () => {
      active = false;
      void openSection.then(stop => stop()).catch(() => {});
    };
  }, []);

  const sectionVisible = !!activeModule || visibleSections.some((entry) => entry.value === section);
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

        {sectionVisible && section === "hotkeys" && <GeneralPreferences settings={settings}
          matches={matches} shortcuts={shortcuts} busy={busy} error={error} setError={setError}
          run={run} showToast={showToast}/>}
        {sectionVisible && section === "appearance" && <AppearancePreferences settings={settings}
          matches={matches} busy={busy} error={error} run={run}
          shownOpacity={shownOpacity} updateOpacity={updateOpacity}/>}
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
        {sectionVisible && section === "about" && <AboutPreferences version={settings.version}/>}
      </div>
      {shortcuts.dialog}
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
