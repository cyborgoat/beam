import { t, label as uiLabel } from "../i18n.ts";
import { useEffect, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from "react";
import { ChevronRight, LayoutGrid, Pin } from "lucide-react";
import { watchWidgets } from "./watchWidgets";
import { commands, type DesktopWidgets, type ModuleInfo, type WidgetChange } from "../bindings";
import { Alert, Button, Select, Switch } from "../ui/controls";
import { PluginIcon } from "../PluginIcon";
import { errorMessage } from "../preferences-client";
import { matchesSearch } from "../settingsSearch";
import "./settings.css";

type Branches = Record<string, boolean>;

export function widgetMatches(module: ModuleInfo, query: string) {
  return module.widgets.some(w => matchesSearch(query, module.name, w.title, w.description, module.name + " " + w.title));
}

// Arrow keys navigate disclosures. Tab still reaches every switch and pin.
function navigateBranches(event: KeyboardEvent<HTMLElement>) {
  const button = event.target;
  if (!(button instanceof HTMLButtonElement) || !button.matches(".widget-branch")) return;
  const open = button.getAttribute("aria-expanded") === "true";
  const group = button.closest(".widget-group");
  let next: HTMLElement | null | undefined;
  switch (event.key) {
    case "ArrowRight":
      if (!open) button.click();
      else if (button.parentElement === group) next = group?.querySelector(".widget-line .widget-branch");
      break;
    case "ArrowLeft":
      if (open) button.click();
      else next = group?.querySelector(".widget-branch");
      break;
    case "ArrowDown":
    case "ArrowUp": {
      const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".widget-branch"))
        .filter(row => !row.closest("[hidden]"));
      next = rows[rows.indexOf(button) + (event.key === "ArrowDown" ? 1 : -1)];
      break;
    }
    default: return;
  }
  event.preventDefault();
  next?.focus();
}

export function WidgetSettings({ modules, busy, query, expanded, setExpanded, browse, configure }: {
  modules: ModuleInfo[];
  busy: boolean;
  query: string;
  expanded: Branches;
  setExpanded: Dispatch<SetStateAction<Branches>>;
  browse: () => void;
  configure: (plugin: string) => void;
}) {
  const [saved, setSaved] = useState<DesktopWidgets>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [searchBranches, setSearchBranches] = useState<Branches>({});
  useEffect(() => { setSearchBranches({}); }, [query]);

  useEffect(() => watchWidgets(commands.desktopWidgets, setSaved, setError), [modules]);

  async function run(change: () => Promise<unknown>) {
    setSaving(true);
    setError("");
    try { await change(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setSaving(false); }
  }

  const providers = modules.filter(m => m.widgets.length);
  const first = providers.find(m => m.enabled)?.id;
  const searching = !!query.trim();
  const branches = searching ? searchBranches : expanded;
  const setBranches = searching ? setSearchBranches : setExpanded;
  const disabled = !saved || saving || busy;
  const anyOn = providers.some(m => m.enabled && m.widgets.some(w =>
    saved?.placements.some(p => p.plugin === m.id && p.widget === w.id && !p.hidden)));

  function disclosure(key: string, open: boolean) {
    return {
      "aria-expanded": open,
      "aria-controls": "branch-" + key,
      onClick: () => setBranches(prev => ({ ...prev, [key]: !open })),
    };
  }

  return <section className="widget-settings" aria-label={t("Widgets")} onKeyDown={navigateBranches}>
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
    </div> : <p className="plugin-section-hint" role="status">
      {saved?.hidden ? t("All widgets are temporarily hidden. Show All restores the ones you had on.")
        : t("Pin a widget to keep it above apps on this desktop.")}
    </p>}
    {providers.map(module => {
      const { id, name, widgets, enabled } = module;
      const branch = "plugin-" + id;
      const open = branches[branch] ?? (searching && widgetMatches(module, query) || id === first);
      const placements = saved?.placements.filter(p => p.plugin === id) ?? [];
      const count = widgets.filter(w => placements.some(p => p.widget === w.id && !p.hidden)).length;
      return <section className="preference-card widget-group" key={id}>
        <button type="button" className="widget-branch" {...disclosure(branch, open)}>
          <ChevronRight size={15} aria-hidden="true"/>
          <PluginIcon icon={module.icon} pluginId={id}/>
          <strong>{name}</strong>
          <small>{enabled ? t("{0} of {1} on", count, widgets.length) : t("Plugin disabled")}</small>
        </button>
        <div hidden={!open} id={"branch-" + branch}>
          {!enabled && <button className="text-button" onClick={() => configure(id)}>{t("Open")} {name} {t("Settings →")}</button>}
          {widgets.map(spec => {
            const key = id + "/" + spec.id;
            const details = branches[key] ?? (searching && matchesSearch(query, spec.title, spec.description, name + " " + spec.title));
            const current = placements.find(p => p.widget === spec.id);
            const visible = !!current && !current.hidden && !saved?.hidden;
            const pinned = visible && current.pinned;
            const locked = disabled || !enabled;
            const change = (action: WidgetChange) => void run(() =>
              commands.configureWidget(id, spec.id, module.plugin_revision, action));
            const pinLabel = pinned ? t("Unpin from top") : visible ? t("Always on top") : t("Show and pin on top");
            return <div className="widget-node" key={key}>
              <div className="widget-line">
                <button type="button" className="widget-branch" {...disclosure(key, details)}>
                  <ChevronRight size={14} aria-hidden="true"/>
                  <span>{spec.title}</span>
                </button>
                <button type="button" className="icon-button widget-pin" aria-pressed={!!current?.pinned}
                  title={pinLabel} aria-label={spec.title + " – " + pinLabel} disabled={locked}
                  onClick={() => change(pinned ? "unpin" : "pin")}><Pin size={15}/></button>
                <Switch aria-label={t("Show {0} on desktop", spec.title)} checked={visible} disabled={locked}
                  onCheckedChange={on => change(on ? "show" : "hide")}/>
              </div>
              <div className="widget-details" id={"branch-" + key} hidden={!details}>
                <p>{spec.description}</p>
                <div>
                  <span>{t("Size")}</span>
                  <Select label={t("{0} size", spec.title)} value={current?.small ? "Small" : "Medium"}
                    options={["Small", "Medium"]} renderOption={uiLabel} disabled={locked || !current}
                    onChange={size => change(size === "Small" ? "small" : "medium")}/>
                  <Button variant="ghost" disabled={locked || !current} onClick={() => change("reset")}>{t("Reset Position")}</Button>
                  <Button variant="ghost" disabled={locked || !current} title={t("Forget saved size, position and pin")}
                    onClick={() => change("remove")}>{t("Remove")}</Button>
                </div>
              </div>
            </div>;
          })}
        </div>
      </section>;
    })}
  </section>;
}
