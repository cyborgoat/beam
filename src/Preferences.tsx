import { t } from "./i18n.ts";
import { localCommands } from "./plugins/aliases";
import { AI_CHAT_ID } from "./ai/access";
import { WidgetSettings, widgetMatches } from "./widgets/WidgetSettings";
import { PluginBrowser } from "./PluginSettings";
import { usePlugins } from "./plugins/usePlugins";
import { PluginIcon } from "./PluginIcon";
import { listen } from "@tauri-apps/api/event";
import { Info, FolderOpen, LayoutGrid, Monitor, Puzzle, Search, Settings2, X } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { commands, type Preferences, type PreferencesSection } from "./bindings";
import { applyUiOpacity, errorMessage, mac } from "./preferences-client";
import { useToast } from "./ui/feedback";
import { matchesSearch, searchSettings } from "./settingsSearch";
import { GeneralPreferences } from "./preferences/GeneralPreferences";
import { AppearancePreferences } from "./preferences/AppearancePreferences";
import { AboutPreferences } from "./preferences/AboutPreferences";
import { IndexingPreferences } from "./preferences/IndexingPreferences";
import { useShortcutRecording } from "./preferences/useShortcutRecording";

const sections = [
  { value: "hotkeys", get label() { return t("General"); }, icon: Settings2 },
  { value: "appearance", get label() { return t("Appearance"); }, icon: Monitor },
  { value: "indexing", get label() { return t("Search Scope"); }, icon: FolderOpen },
  { value: "browse_plugins", get label() { return t("Plugins"); }, icon: Puzzle },
  { value: "widgets", get label() { return t("Widgets"); }, icon: LayoutGrid },
  { value: "about", get label() { return t("About"); }, icon: Info },
] as const;

interface PreferencesProps {
  settings: Preferences;
  onChange: (settings: Preferences) => void;
}

export function PreferencesPanel({ settings, onChange }: PreferencesProps) {
  const [section, setSection] = useState<PreferencesSection>(settings.section);
  const plugins = usePlugins(section === "browse_plugins");
  const updateCount = plugins.catalog.updates.size;
  const [focusPlugin, setFocusPlugin] = useState<string>();
  const [browseVisit, setBrowseVisit] = useState(0);
  const [toolsVisit, setToolsVisit] = useState(0);
  const moduleId = section === "ai_tools" ? AI_CHAT_ID : typeof section === "object" ? section.plugin : undefined;
  const [navQuery, setNavQuery] = useState("");
  const { feedback, showToast } = useToast(2400, "preferences");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const opacityQueue = useRef<{ pending: number | null; saving: boolean }>({ pending: null, saving: false });
  const searchRef = useRef<HTMLInputElement>(null);

  const shownOpacity = opacityDraft ?? settings.opacity;

  const matches = useMemo(() => searchSettings(navQuery, mac), [navQuery, settings.locale]);
  const shortcuts = useShortcutRecording({
    busy, setBusy, setError, onChange, showToast, launcherHotkeyItems: matches.launcherHotkeyItems,
  });
  const visibleSections = useMemo(() => sections.filter(entry => matches.sections[entry.value] ||
    (entry.value === "widgets" && plugins.settings?.modules.some(module => widgetMatches(module, navQuery)))),
    [matches, plugins.settings, navQuery]);

  const visibleModules = useMemo(() => plugins.settings?.modules.filter((module) =>
    matchesSearch(navQuery, "plugins", module.name, module.description,
      ...(module.id === AI_CHAT_ID ? ["Chat font size", t("Chat font size"), "text size"] : []),
      ...module.fields.flatMap((field) => [field.label, field.group]),
      module.alias_group?.alias ?? "",
      ...localCommands(module).flatMap(command => [command.name, command.alias, ...command.shortcuts]))
  ) ?? [], [plugins.settings, navQuery, settings.locale]);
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
    void plugins.catalog.refresh();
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
      <nav className="preferences-nav" aria-label={t("Settings")}>
        <label className="preferences-search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={navQuery}
            placeholder={t("Search settings…")}
            aria-label={t("Search settings")}
            onChange={(event) => setNavQuery(event.target.value)}
          />
          {navQuery && (
            <button
              type="button"
              className="preferences-search-clear"
              aria-label={t("Clear search")}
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
              {value === "browse_plugins" && updateCount > 0 && (
                <span className="plugin-update-dot" role="img" aria-label={t("Plugin updates available")}
                  title={t("Plugin updates available")} />
              )}
            </button>
          ))}
          {aiChat && (
            <button type="button" onClick={() => selectSection({ plugin: aiChat.id })}
              aria-current={moduleId === aiChat.id ? "page" : undefined}>
              <PluginIcon icon={aiChat.icon} pluginId={aiChat.id} /> {aiChat.name}
            </button>
          )}
          {installed.length > 0 && <h2 className="plugin-nav-label">{t("Installed")}</h2>}
          {installed.map((module) => (
            <button key={module.id} type="button" onClick={() => selectSection({ plugin: module.id })}
              aria-current={module.id === moduleId ? "page" : undefined}>
              <PluginIcon icon={module.icon} pluginId={module.id} /> {module.name}
            </button>
          ))}
          {!visibleModules.length && visibleSections.length === 0 && (
            <p className="preferences-nav-empty">{t("No matching settings")}</p>
          )}
        </div>
      </nav>

      <div className="preferences-content" ref={content}>
        {!sectionVisible && !(moduleId && !navQuery.trim()) && (
          <div className="preferences-empty">
            <Search size={18} aria-hidden="true" />
            <p>{visibleSections.length || visibleModules.length
              ? t("Choose a matching setting in the sidebar.")
              : t("No settings match “{0}”.", navQuery.trim())}</p>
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
          <WidgetSettings modules={plugins.settings.modules} busy={plugins.busy} query={matches.sections.widgets ? "" : navQuery}
            browse={() => { setNavQuery(""); selectSection("browse_plugins"); }}
            configure={plugin => { setNavQuery(""); selectSection({ plugin }); }}/>
          : <p role="status">{plugins.error || t("Loading widgets…")}</p>)}
        {sectionVisible && section === "indexing" && <IndexingPreferences matches={matches.indexing} clearSearch={() => setNavQuery("")} />}
        {sectionVisible && section === "about" && <AboutPreferences version={settings.version}/>}
      </div>
      {shortcuts.dialog}
      {feedback}
    </main>
  );
}
