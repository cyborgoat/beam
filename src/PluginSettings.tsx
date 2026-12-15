import { SearchExamples } from "./SearchExample";
import { presentations } from "./plugins/native";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, CloudDownload, PackagePlus, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import {
  commands,
  type CatalogPlugin_Serialize,
  type PluginChange,
  type PluginSettings,
  type Field,
  type ModuleInfo,
  type Quicklink,
} from "./bindings";
import { errorMessage } from "./preferences-client";
import { PluginIcon } from "./PluginIcon";
import { Alert, Badge, Button, ConfirmDialog, Input, Select, Switch } from "./ui/controls";

function sourceLabel(module: ModuleInfo): string {
  if (module.source === "bundled") return "Bundled Plugin";
  if (module.source === "user") {
    return module.overriding_bundled ? "Override" : "Installed Plugin";
  }
  return "Built-in";
}

function permissionLabel(permission: string): string {
  switch (permission) {
    case "storage":
      return "Save data locally";
    case "files:pick":
      return "Pick files";
    case "files:open":
      return "Open files";
    case "clipboard":
      return "Copy text to the clipboard";
    case "open_url":
      return "Open URLs";
    default:
      return permission;
  }
}

export function usePlugins() {
  const [settings, setSettings] = useState<PluginSettings>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const queue = useRef(Promise.resolve());

  const enqueue = useCallback((action: () => Promise<PluginSettings>, reportSuccess = true) => {
    const pending = queue.current.then(async () => {
      if (reportSuccess) setError("");
      try {
        setSettings(await action());
        return true;
      } catch (reason) {
        setError(errorMessage(reason));
        return false;
      }
    });
    queue.current = pending.then(() => {});
    return pending;
  }, []);

  useEffect(() => {
    const refresh = () => void enqueue(() => commands.pluginSettings(), false);
    refresh();
    const stop = listen("beam://plugins-changed", refresh).catch((reason) => {
      setError(errorMessage(reason));
    });
    const failures = listen<string>("beam://plugin-install-failed", event => setError(event.payload))
      .catch(reason => setError(errorMessage(reason)));
    return () => {
      void stop.then(unlisten => unlisten?.());
      void failures.then(unlisten => unlisten?.());
    };
  }, [enqueue]);

  function update(change: PluginChange) {
    return enqueue(() => commands.updatePlugins(change));
  }
  function setCommandAlias(id: string, alias: string) {
    return update({ kind: "command", id, options: { alias, enabled: true } });
  }

  async function runPluginAction(action: () => Promise<PluginSettings>) {
    setBusy(true);
    try {
      return await enqueue(action);
    } finally {
      setBusy(false);
    }
  }

  function installFromFile() {
    return runPluginAction(() => commands.installPluginFromFile());
  }

  function installFromCatalog(pluginId: string) {
    return runPluginAction(() => commands.installPluginFromCatalog(pluginId));
  }

  function uninstallPlugin(pluginId: string, purgeData: boolean, hideBundled = true) {
    return runPluginAction(() => commands.uninstallPlugin(pluginId, purgeData, hideBundled));
  }

  return {
    settings,
    error,
    busy,
    update,
    setError,
    setCommandAlias,
    installFromFile,
    installFromCatalog,
    uninstallPlugin,
  };
}

export type State = ReturnType<typeof usePlugins>;

function Editable({ label, value, save, range, placeholder, disabled }: {
  label: string; value: string; save: (value: string) => void;
  range?: { min: number; max: number }; placeholder?: string; disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  return <Input className="plugin-input" aria-label={label} type={range ? "number" : "text"}
    min={range?.min} max={range?.max} value={draft ?? value} placeholder={placeholder} disabled={disabled}
    onChange={(event) => setDraft(event.target.value)}
    onBlur={() => {
      if (draft !== undefined && draft !== value) save(draft);
      setDraft(undefined);
    }}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter") event.currentTarget.blur();
      if (event.key === "Escape") {
        event.preventDefault();
        setDraft(undefined);
      }
    }} />;
}

function Setting({ field, save, disabled }: { field: Field; save: (value: string) => void; disabled: boolean }) {
  const { label, value, control } = field;
  return (
    <div className="plugin-row">
      <span>{label}</span>
      {control.kind === "toggle" ?
        <Switch aria-label={label} checked={value === "true"} disabled={disabled}
          onCheckedChange={(checked) => save(String(checked))} /> :
        control.kind === "select" ?
          <Select label={label} options={control.options} value={value} onChange={save} disabled={disabled} /> :
          <Editable label={label} value={value} save={save} disabled={disabled}
            range={control.kind === "number" ? control : undefined} />}
    </div>
  );
}

type Entry = CatalogPlugin_Serialize;
const defaultRegistry = "https://beam.x21labs.com/plugins/catalog.json";

export function PluginBrowser({ state, module, browse, onBrowse }: {
  state: State;
  module?: ModuleInfo;
  browse: boolean;
  onBrowse: () => void;
}) {
  const [catalog, setCatalog] = useState<Entry[]>();
  const [registry, setRegistry] = useState<string>();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Entry | ModuleInfo>();
  const request = useRef(0);
  const builtin = module?.source === "builtin";
  const builtins = state.settings?.modules.filter(item => item.source === "builtin") ?? [];

  const refresh = useCallback(async () => {
    const token = ++request.current;
    setLoading(true);
    setError("");
    try {
      const url = await commands.pluginRegistry();
      if (token !== request.current) return;
      setRegistry(url);
      const result = await commands.fetchPluginCatalog();
      if (token === request.current) setCatalog(result.plugins);
    } catch (reason) {
      if (token === request.current) setError(errorMessage(reason));
    } finally {
      if (token === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!builtin) void refresh();
    return () => { request.current++; };
  }, [refresh, builtin]);

  async function saveRegistry() {
    if (draft === undefined) return;
    try {
      await commands.setPluginRegistry(draft);
      state.setError("");
      setDraft(undefined);
      setCatalog(undefined);
      await refresh();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  const detail = module ?? selected;
  if (detail) {
    const local = state.settings?.modules.find(item => item.id === detail.id);
    return <PluginDetails key={detail.id} state={state} fallback={detail} module={local}
      entry={local?.source === "builtin" ? undefined : catalog?.find(item => item.id === detail.id)}
      configure={!browse} back={() => { setSelected(undefined); onBrowse(); }}
      retain={() => setSelected(detail)} />;
  }
  if (!browse) return <Button variant="ghost" onClick={onBrowse}>Plugins</Button>;
  return <div className="plugin-page">
    <div className="preferences-header preferences-header-row">
      <h1>Plugins</h1>
      <Button disabled={state.busy} onClick={() => void state.installFromFile()}>
        <PackagePlus size={14} /> Install from File…
      </Button>
    </div>
    {builtins.length > 0 && <section className="plugin-section">
      <h2 className="preferences-section-label">Included with Beam</h2>
      <div className="preference-card">
        {builtins.map(item => <button key={item.id} className="plugin-row browse-entry" onClick={() => setSelected(item)}>
          <PluginIcon icon={item.icon} />
          <span><strong>{item.name}</strong><small>{item.description}</small></span>
          <small>{item.enabled ? "" : "Disabled"}</small><ChevronRight size={15} />
        </button>)}
      </div>
    </section>}
    <div className="registry-controls">
      {draft === undefined ? <>
        <span title={registry || defaultRegistry}>{registry || "Beam registry"}</span>
        <Button variant="ghost" onClick={() => setDraft(registry ?? "")}>Change registry</Button>
      </> : <form onSubmit={event => { event.preventDefault(); void saveRegistry(); }}>
        <label>Plugin registry URL
          <Input type="url" autoFocus placeholder={defaultRegistry} value={draft}
            onChange={event => setDraft(event.target.value)} />
        </label>
        <span>Leave blank to use the Beam registry. Only use sources you trust.</span>
        <div className="plugin-actions">
          <Button type="button" variant="ghost" onClick={() => setDraft(undefined)}>Cancel</Button>
          <Button type="submit">Save</Button>
        </div>
      </form>}
    </div>
    {state.error && <Alert>{state.error}</Alert>}
    {error && <Alert>{error} <Button variant="ghost" disabled={loading} onClick={() => void refresh()}>Retry</Button></Alert>}
    {!!state.settings?.plugin_errors.length && <details className="plugin-load-issues">
      <summary><TriangleAlert size={13} /> Plugin Load Issues ({state.settings.plugin_errors.length})</summary>
      <ul>{state.settings.plugin_errors.map(({ folder, message }) =>
        <li key={folder}><strong>{folder}</strong> {message}</li>)}</ul>
    </details>}
    {loading && !catalog && <p>Loading plugins…</p>}
    {!loading && !error && catalog?.length === 0 && <p>No plugins in this registry.</p>}
    <div className="preference-card">
      {catalog?.map(entry => {
        const local = state.settings?.modules.find(item => item.id === entry.id);
        return <button key={entry.id} className="plugin-row browse-entry" onClick={() => {
          state.setError("");
          setSelected(entry);
        }}>
          <PluginIcon icon={entry.icon} />
          <span><strong>{entry.name}</strong><small>{entry.description}</small></span>
          <small>{local ? entry.action === "Update" ? "Update available" : entry.action === "Replace" ? "Different source" : "Installed" : "v" + entry.version}</small>
          <ChevronRight size={15} />
        </button>;
      })}
    </div>
  </div>;
}

function PluginDetails({ state, fallback, module, entry, configure, back, retain }: {
  state: State;
  fallback: Entry | ModuleInfo;
  module?: ModuleInfo;
  entry?: Entry;
  configure: boolean;
  back: () => void;
  retain: () => void;
}) {
  const { update, error, busy } = state;
  const plugin = module ?? entry ?? fallback;
  const { id, name, icon, description, version, permissions } = plugin;
  const [settings, setSettings] = useState(configure && !!module);
  const [completed, setCompleted] = useState(false);
  const [notice, setNotice] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetVersion, setResetVersion] = useState(0);
  const [remove, setRemove] = useState<"restore" | "uninstall">();
  const [purge, setPurge] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState(0);
  const [failed, setFailed] = useState("");
  const image = entry?.previews[preview];
  const restore = remove === "restore";
  const showSettings = settings && !!module;
  const canInstall = entry && !completed && (!module || !!entry.action && entry.action !== "Install");
  const fields = module?.fields ?? [];
  const native = module?.source === "builtin" ? presentations[id] : undefined;
  const [template, setTemplate] = useState<Quicklink>();
  const visible = fields.filter(field => !native?.hidden?.(field, fields));
  const groups = Array.from(new Set(visible.map(field => field.group)));
  const items = module?.commands.map(command => ({
    name: command.name, alias: command.options.alias,
    subtitle: entry?.commands.find(item => item.name === command.name)?.subtitle,
  })) ?? entry?.commands ?? [];

  const catalogExamples = entry?.examples.map(example => {
    const [token, ...args] = example.input.split(" ");
    const original = entry.commands.find(cmd => cmd.alias && cmd.alias.toLowerCase() === token.toLowerCase());
    const current = original && module?.commands.find(cmd => cmd.name === original.name);
    if (!current) return example;
    const alias = current.options.alias;
    if (!alias) return {input: current.name, description: "Press Enter to open " + current.name + "."};
    return {...example, input: [alias, ...args].join(" ")};
  }) ?? [];
  const featured = module?.search_example;
  const examples = featured
    ? [featured, ...catalogExamples.filter(item => item.input !== featured.input)]
    : catalogExamples.length ? catalogExamples : items.length
      ? [{input: items[0].alias || items[0].name, description: "Press Enter to open " + items[0].name + "."}]
      : [];

  async function resetDefaults() {
    if (resetting) return;
    setResetting(true);
    if (await update({ kind: "reset", id })) {
      setTemplate(undefined);
      setResetVersion(version => version + 1);
      setResetOpen(false);
      setNotice(name + " defaults restored.");
    }
    setResetting(false);
  }

  async function confirm() {
    retain();
    if (!await state.uninstallPlugin(id, !restore && purge, !restore)) return;
    setRemove(undefined);
    setCompleted(false);
    setSettings(false);
    setNotice(restore ? "Bundled " + name + " restored." : name + " uninstalled.");
  }

  return <div className="plugin-page">
    <Button variant="ghost" onClick={back}><ChevronLeft size={14}/> Plugins</Button>
    <header className="showcase-header">
      <PluginIcon icon={icon} />
      <div>
        <div className="plugin-page-meta">
          <h1>{name}</h1>
          {module && <Badge accent={module.enabled}>{sourceLabel(module)}</Badge>}
          {module && !module.enabled && <span>Disabled</span>}
          {version && <span>v{version}</span>}
        </div>
        <p>{description}</p>
      </div>
      {canInstall && <Button disabled={busy} onClick={async () => {
        if (await state.installFromCatalog(id)) {
          setCompleted(true);
          setNotice(name + (module ? " updated." : " installed."));
        }
      }}><CloudDownload size={14} />{module ? entry.action : "Install"}</Button>}
    </header>
    {notice && <p role="status">{notice}</p>}
    {error && !resetOpen && !remove && <Alert>{error}</Alert>}
    {module && <div className="showcase-tabs">
      <button aria-pressed={!showSettings} onClick={() => setSettings(false)}>Overview</button>
      <button aria-pressed={showSettings} onClick={() => setSettings(true)}>Settings</button>
    </div>}
    {!showSettings ? <>
      {native && module && <native.Overview state={state} module={module} add={link => {
        setTemplate(link);
        setSettings(true);
      }} />}
      {!native && (module && !module.enabled
        ? <p className="plugin-about">Enable {name} in Settings to try it in Beam.</p>
        : <SearchExamples examples={examples} installed={!!module} />)}
      {image && failed !== image.url && <div className="showcase-frame">
        <img src={image.url} alt={image.alt} onError={() => setFailed(image.url)} />
      </div>}
      {image && failed !== image.url && entry && entry.previews.length > 1 && <div className="showcase-options">
        {entry.previews.map((item,index) => <button key={item.url} aria-pressed={index === preview}
          onClick={() => setPreview(index)}>{item.label}</button>)}
      </div>}
      {entry?.about && <p className="plugin-about">{entry.about}</p>}
      {items.length > 1 && <section className="plugin-section">
        <h2 className="preferences-section-label">Commands</h2>
        <div className="preference-card">{items.map(item => <div key={item.name} className="plugin-row command-info">
          <span>{item.name}<small>{item.subtitle}</small></span>{item.alias && <kbd>{item.alias}</kbd>}
        </div>)}</div>
      </section>}
      {permissions.length > 0 && <section className="plugin-section">
        <h2 className="preferences-section-label">Permissions</h2>
        <p className="plugin-about">{permissions.map(permissionLabel).join(" · ")}</p>
      </section>}
    </> : <>
      <div className="preference-card"><div className="plugin-row"><span>Enable {name}</span>
        <Switch aria-label={"Enable " + name} checked={module.enabled} disabled={busy}
          onCheckedChange={enabled => void update({ kind: "toggle", id, enabled })} />
      </div></div>
      <div className="plugin-actions reset-actions">
      <Button variant="ghost" className="plugin-reset" disabled={busy || resetting}
        onClick={event => {
          trigger.current = event.currentTarget;
          setNotice("");
          state.setError("");
          setResetOpen(true);
        }}>
        <RotateCcw size={14} /> Reset to Defaults
      </Button>
      </div>
      {native && <native.Settings key={resetVersion} module={module} state={state} initial={template} clear={() => setTemplate(undefined)} />}
      {groups.map((group) => (
        <section key={group} className="plugin-section">
          <h2 className="preferences-section-label">{group}</h2>
          <div className="preference-card">
            {visible.filter(field => field.group === group).map((field) => (
              <Setting key={field.key} field={field} disabled={busy}
                save={(value) => void update({ kind: "set", id, key: field.key, value })} />
            ))}
          </div>
        </section>
      ))}
      {module.commands.length > 0 && (
        <section className="plugin-section">
          <h2 className="preferences-section-label">Commands</h2>
          <div className="preference-card">
            {module.commands.map(({ id, name, options }) => (
              <div key={id} className="plugin-row">
                <span>{name}</span>
                <Editable label={name + " alias"} value={options.alias} placeholder="Add alias" disabled={busy}
                  save={(alias) => void state.setCommandAlias(id, alias)} />
              </div>
            ))}
          </div>
          <p className="plugin-section-hint">Set an alias to add a launcher shortcut.</p>
        </section>
      )}

      {module.source !== "builtin" && <div className="plugin-actions">
        {module.overriding_bundled && <Button disabled={busy} variant="ghost" onClick={event => {
          trigger.current = event.currentTarget;
          state.setError("");
          setRemove("restore");
        }}>Restore Bundled</Button>}
        <Button variant="destructive" disabled={busy} onClick={event => {
          trigger.current = event.currentTarget;
          state.setError("");
          setPurge(false);
          setRemove("uninstall");
        }}><Trash2 size={13}/> Uninstall</Button>
      </div>}
    </>}
    {resetOpen && <ConfirmDialog title={`Reset ${name} to defaults?`}
      description={id === "quicklinks"
        ? "This enables Quicklinks, restores Wikipedia (wiki) and resets search settings. All saved links will be enabled and their other aliases cleared. Links, icons and prompts are kept. Unsaved edits will be discarded."
        : "This enables the plugin and restores its original settings and command aliases. Saved data and files are kept."}
      confirmLabel="Reset to Defaults" busy={busy || resetting} error={error} returnFocus={trigger}
      onCancel={() => { setResetOpen(false); state.setError(""); }}
      onConfirm={() => void resetDefaults()} />}
    {remove && <ConfirmDialog title={restore ? `Restore bundled ${name}?` : `Uninstall ${name}?`}
      description={restore ? "Remove the override and keep your saved data." :
        "Remove the plugin from Beam. Keep saved data for a future reinstall or delete it permanently."}
      confirmLabel={restore ? "Restore Bundled" : "Uninstall"} busy={busy} error={error} returnFocus={trigger}
      onCancel={() => setRemove(undefined)} onConfirm={() => void confirm()}>
      {!restore && <div className="plugin-purge-option"><span>Also delete saved data</span>
        <Switch aria-label="Also delete saved data" checked={purge} disabled={busy} onCheckedChange={setPurge} />
      </div>}
    </ConfirmDialog>}
  </div>;
}
