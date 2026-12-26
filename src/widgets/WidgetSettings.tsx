import { t } from "../i18n.ts";
import { useEffect, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, LayoutGrid, Pin, RotateCcw, Minus } from "lucide-react";
import { watchWidgets } from "./watchWidgets";
import { commands, type DesktopWidgets, type ModuleInfo, type WidgetChange } from "../bindings";
import { Alert, Button, MenuItem, OverflowMenu, Switch } from "../ui/controls";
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
    </div> : <p className="plugin-section-hint" role="status">
      {saved?.hidden ? t("All widgets are temporarily hidden. Show All restores the ones you had on.")
        : t("Pin a widget to keep it above apps on this desktop.")}
    </p>}
    {providers.filter(module => !query || widgetMatches(module, query)).map(module => {
      const { id, name, widgets, enabled } = module;
      const placements = saved?.placements.filter(p => p.plugin === id) ?? [];
      const count = widgets.filter(w => placements.some(p => p.widget === w.id && !p.hidden)).length;
      return <section className="preference-card widget-group" key={id} aria-label={name}>
        <header>
          <PluginIcon icon={module.icon} pluginId={id}/>
          <strong>{name}</strong>
          {enabled ? <small>{saved && t("{0} of {1} on", count, widgets.length)}</small> :
            <button className="text-button" onClick={() => configure(id)}>{t("Plugin disabled")} · {t("Settings →")}</button>}
        </header>
        {widgets.map(spec => {
          const current = placements.find(p => p.widget === spec.id);
          const visible = !!current && !current.hidden && !saved?.hidden;
          const pinned = visible && current.pinned;
          const locked = disabled || !enabled;
          const change = (action: WidgetChange) => void run(() =>
            commands.configureWidget(id, spec.id, module.plugin_revision, action));
          const pinLabel = pinned ? t("Unpin from top") : visible ? t("Always on top") : t("Show and pin on top");
          const label = name + " · " + spec.title;
          return <div className="widget-line" key={spec.id}>
            <div className="widget-description">
              <strong>{spec.title}</strong>
              <p>{spec.description}</p>
            </div>
            <button type="button" className="icon-button widget-pin" aria-pressed={pinned}
              title={pinLabel} aria-label={label + " – " + pinLabel} disabled={locked}
              onClick={() => change(pinned ? "unpin" : "pin")}><Pin size={15}/></button>
            <OverflowMenu label={t("{0} options", label)} disabled={locked || !current}>
              <Menu.RadioGroup className="widget-size-options" aria-label={t("{0} size", label)}
                value={current?.small ? "small" : "medium"} onValueChange={size => change(size)}>
                <div className="widget-menu-title">{t("Size")}</div>
                {(["small", "medium"] as const).map(size =>
                  <Menu.RadioItem key={size} value={size}>
                    <Menu.RadioItemIndicator keepMounted><Check size={14}/></Menu.RadioItemIndicator>
                    {size === "small" ? t("Small") : t("Medium")}
                  </Menu.RadioItem>)}
              </Menu.RadioGroup>
              <Menu.Separator className="widget-menu-divider"/>
              <MenuItem onClick={() => change("reset")}><RotateCcw size={14}/>{t("Reset Position")}</MenuItem>
              <MenuItem className="danger" title={t("Forget saved size, position and pin")}
                onClick={() => change("remove")}><Minus size={14}/>{t("Remove")}</MenuItem>
            </OverflowMenu>
            <Switch aria-label={t("Show {0} on desktop", label)} checked={visible} disabled={locked}
              onCheckedChange={on => change(on ? "show" : "hide")}/>
          </div>;
        })}
      </section>;
    })}
  </section>;
}
