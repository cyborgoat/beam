import { t } from "../i18n.ts";
import { useEffect, useState } from "react";
import { ChevronRight, LayoutGrid } from "lucide-react";
import { watchWidgets } from "./watchWidgets";
import { commands, type DesktopWidgets, type ModuleInfo } from "../bindings";
import { Alert, Button, Switch } from "../ui/controls";
import { PluginIcon } from "../PluginIcon";
import { errorMessage } from "../preferences-client";
import { matchesSearch } from "../settingsSearch";
import "./settings.css";

export function widgetMatches(module: ModuleInfo, query: string) {
  return module.widgets.some(w => matchesSearch(query, module.name, w.title, w.description, module.name + " " + w.title));
}

export function WidgetSettings({ modules, busy, query, browse, configure }: {
  modules: ModuleInfo[];
  busy: boolean;
  query: string;
  browse: () => void;
  configure: (plugin: string) => void;
}) {
  const [saved, setSaved] = useState<DesktopWidgets>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => watchWidgets(commands.desktopWidgets, setSaved, setError), [modules]);

  async function run(change: () => Promise<unknown>) {
    setSaving(true);
    setError("");
    try { await change(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setSaving(false); }
  }

  const providers = modules.filter(m => m.widgets.length);
  const disabled = !saved || saving || busy;
  const anyOn = providers.some(m => m.enabled && m.widgets.some(w =>
    saved?.placements.some(p => p.plugin === m.id && p.widget === w.id && !p.hidden)));

  return <section className="widget-settings" aria-label={t("Widgets")}>
    <header>
      <h1>{t("Widgets")}</h1>
      {!!providers.length && <Button disabled={disabled || (!anyOn && !saved?.hidden)}
        onClick={() => void run(() => commands.toggleWidgets())}>
        {saved?.hidden ? t("Show All") : t("Hide All")}
      </Button>}
    </header>
    {error && <Alert>{error}</Alert>}
    {!providers.length ? <div className="preferences-empty">
      <LayoutGrid size={22} aria-hidden="true"/>
      <p>{t("Install a plugin that offers desktop widgets to get started.")}</p>
      <Button onClick={browse}>{t("Browse Plugins")}</Button>
    </div> : saved?.hidden && <p className="plugin-section-hint" role="status">
      {t("All widgets are temporarily hidden. Show All restores the ones you had on.")}
    </p>}
    {providers.filter(module => !query || widgetMatches(module, query)).map(module =>
      <WidgetGroup key={(query ? "search:" : "") + module.id} module={module} searching={!!query}
        saved={saved} disabled={disabled} configure={configure}
        toggle={(widget, on) => void run(() => commands.configureWidget(
          module.id, widget, module.plugin_revision, on ? "show" : "hide",
        ))} />
    )}
  </section>;
}

function WidgetGroup({ module, saved, disabled, searching, configure, toggle }: {
  module: ModuleInfo;
  saved?: DesktopWidgets;
  disabled: boolean;
  searching: boolean;
  configure: (plugin: string) => void;
  toggle: (widget: string, on: boolean) => void;
}) {
  const { id, name, widgets, enabled } = module;
  const active = new Set(saved?.placements.filter(p => p.plugin === id && !p.hidden).map(p => p.widget));
  const count = widgets.filter(w => active.has(w.id)).length;
  const preference = "beam.widgets.expanded." + id;
  const [expanded, setExpanded] = useState(() => {
    const stored = localStorage.getItem(preference);
    return searching || (stored === null ? enabled : stored === "true");
  });
  const panel = "widget-list-" + id;
  return <section className="preference-card widget-group" aria-label={name}>
    <h2>
      <button type="button" className="widget-group-trigger" aria-expanded={expanded} aria-controls={panel}
        onClick={() => {
          setExpanded(!expanded);
          if (!searching) localStorage.setItem(preference, String(!expanded));
        }}>
        <PluginIcon icon={module.icon} pluginId={id}/>
        <strong>{name}</strong>
        <small>{!enabled ? t("Plugin disabled") : saved && t("{0} of {1} on", count, widgets.length)}</small>
        <ChevronRight className="widget-chevron" size={15} aria-hidden/>
      </button>
    </h2>
    <div id={panel} hidden={!expanded}>
      {!enabled && <button type="button" className="text-button" onClick={() => configure(id)}>{t("Settings →")}</button>}
      {widgets.map(spec => <div className="widget-line" key={spec.id}>
        <div className="widget-description">
          <strong>{spec.title}</strong>
          <p>{spec.description}</p>
        </div>
        <Switch aria-label={t("Show {0} on desktop", name + " · " + spec.title)}
          checked={active.has(spec.id) && !saved?.hidden} disabled={disabled || !enabled}
          onCheckedChange={on => toggle(spec.id, on)}/>
      </div>)}
    </div>
  </section>;
}
