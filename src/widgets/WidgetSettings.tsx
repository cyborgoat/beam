import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { commands, type ModuleInfo, type Placement } from "../bindings";
import { Alert, Button, Select, Switch } from "../ui/controls";
import { errorMessage } from "../preferences-client";

export function WidgetSettings({ module, busy }: { module: ModuleInfo; busy: boolean }) {
  const [saved, setSaved] = useState<Placement[]>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => commands.desktopWidgets().then(rows => {
      if (active) setSaved(rows);
    }).catch(reason => { if (active) setError(errorMessage(reason)); });
    const stop = listen("beam://widgets-changed", () => void refresh());
    void stop.then(refresh).catch(reason => setError(errorMessage(reason)));
    return () => { active = false; void stop.then(off => off()); };
  }, [module.plugin_revision]);

  async function change(id: string, enabled: boolean, small: boolean, reset = false) {
    setSaving(true);
    setError("");
    try {
      await commands.configureWidget(module.id, id, module.plugin_revision, enabled, small, reset);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  const disabled = !saved || saving || busy || !module.enabled;
  return <section className="plugin-section">
    <h2 className="preferences-section-label">Desktop Widgets</h2>
    {module.widgets.map(spec => {
      const current = saved?.find(p => p.plugin === module.id && p.widget === spec.id);
      return <div className="preference-card" key={spec.id}>
        <div className="plugin-row">
          <span>{spec.title}<small>{spec.description}</small></span>
          <Switch aria-label={"Show " + spec.title + " on desktop"} checked={!!current} disabled={disabled}
            onCheckedChange={enabled => void change(spec.id, enabled, false)}/>
        </div>
        {current && <div className="plugin-row widget-size">
          <span>Size</span>
          <Select label={spec.title + " size"} value={current.small ? "Small" : "Medium"} disabled={disabled}
            options={["Small", "Medium"]} onChange={size => void change(spec.id, true, size === "Small")}/>
          <Button variant="ghost" disabled={disabled} onClick={() => void change(spec.id, true, current.small, true)}>Reset Position</Button>
        </div>}
      </div>;
    })}
    <p className="plugin-section-hint">Visible on your desktop while Beam runs. Show or hide all widgets from Beam’s tray menu.</p>
    {error && <Alert>{error}</Alert>}
  </section>;
}
