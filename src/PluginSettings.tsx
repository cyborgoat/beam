import { PluginGallery } from "../packages/plugin-gallery";
import { Menu } from "@base-ui/react/menu";
import { Tabs } from "@base-ui/react/tabs";
import { CommandHints } from "./CommandHints";
import { availableUpdates, isPluginUpdate, updateSummary } from "./plugins/updates";
import { localCommands, localExample } from "./plugins/aliases";
import { CommandAliases } from "./plugins/CommandAliases";
import { presentations } from "./plugins/native";
import { Channel } from "@tauri-apps/api/core";
import { displayPath } from "./displayPath";
import { formatBytes } from "./formatBytes";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, FolderOpen, FolderInput, Unplug, LoaderCircle, ChevronLeft, Ellipsis, Search, Settings2, Undo2, CloudDownload, PackagePlus, RefreshCw, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import {
  commands,
  type CatalogPlugin_Serialize,
  type PluginShowcase_Serialize,
  type InstallProgress,
  type PluginChange,
  type PluginUpdateProgress,
  type PluginSettings,
  type Field,
  type ModuleInfo,
  type Quicklink,
} from "./bindings";
import { errorMessage } from "./preferences-client";
import { cacheCatalogIcons } from "./plugins/catalogIcons";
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
    case "network":
      return "Connect to domains you allow in Settings";
    case "calendar:read":
      return "Read attached iCalendar files";
    case "notes:folder":
      return "Create subfolders and read, edit, move and trash Markdown files in a folder you choose";
    case "storage":
      return "Save data locally";
    case "files:pick":
      return "Pick files";
    case "files:open":
      return "Open files and show thumbnails";
    case "clipboard":
      return "Copy text to the clipboard";
    case "open_url":
      return "Open URLs";
    default:
      return permission;
  }
}

type Transfer = {
  name: string;
  update: boolean;
  position?: string;
  progress: InstallProgress | { stage: "connecting" | "complete" };
};

export function usePlugins() {
  const [transfer, setTransfer] = useState<Transfer>();
  const [summary, setSummary] = useState<ReturnType<typeof updateSummary>>();
  useEffect(() => {
    if (!summary || summary.failed.length) return;
    const timeout = window.setTimeout(() => setSummary(undefined), 5000);
    return () => window.clearTimeout(timeout);
  }, [summary]);
  useEffect(() => {
    if (transfer?.progress.stage !== "complete") return;
    const timeout = window.setTimeout(() => setTransfer(undefined), 2500);
    return () => window.clearTimeout(timeout);
  }, [transfer]);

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
    setSummary(undefined);
    try {
      return await enqueue(action);
    } finally {
      setBusy(false);
    }
  }

  function installFromFile() {
    return runPluginAction(() => commands.installPluginFromFile());
  }

  async function installFromCatalog(entry: Entry) {
    const info = { name: entry.name, update: entry.action === "Update" };
    const channel = new Channel<InstallProgress>();
    setTransfer({ ...info, progress: { stage: "connecting" } });
    channel.onmessage = progress => setTransfer({ ...info, progress });
    const ok = await runPluginAction(() => commands.installPluginFromCatalog(entry.id, channel));
    channel.onmessage = () => {};
    setTransfer(ok ? { ...info, progress: { stage: "complete" } } : undefined);
  }

  async function updateAll(entries: Entry[]) {
    if (!entries.length || busy) return;
    const channel = new Channel<PluginUpdateProgress>();
    const showProgress = ({ index, progress }: PluginUpdateProgress) => {
      setTransfer({
        name: entries[index].name,
        update: true,
        position: `${index + 1} of ${entries.length}`,
        progress: progress ?? { stage: "connecting" },
      });
    };
    channel.onmessage = showProgress;
    showProgress({ index: 0, progress: null });
    try {
      await runPluginAction(async () => {
        const targets = entries.map(({ id, version }) => ({ id, version }));
        const result = await commands.updatePluginsFromCatalog(targets, channel);
        setSummary(updateSummary(entries, result));
        return result.settings;
      });
    } finally {
      channel.onmessage = () => {};
      setTransfer(undefined);
    }
  }

  function uninstallPlugin(pluginId: string, purgeData: boolean, hideBundled = true) {
    return runPluginAction(() => commands.uninstallPlugin(pluginId, purgeData, hideBundled));
  }

  return {
    settings,
    error,
    busy,
    transfer,
    summary,
    clearSummary: () => setSummary(undefined),
    updateAll,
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

function DownloadStatus({ transfer }: { transfer?: Transfer }) {
  if (!transfer) return null;
  const { name, update, progress } = transfer;
  const labels = {
    connecting: `Connecting to registry for ${name}…`,
    downloading: `Downloading ${name}`,
    verifying: `Verifying ${name}…`,
    installing: `${update ? "Updating" : "Installing"} ${name}…`,
    complete: `${name} ${update ? "updated" : "installed"}`,
  };
  const label = transfer.position ? `${transfer.position} · ${labels[progress.stage]}` : labels[progress.stage];
  const download = progress.stage === "downloading" ? progress : undefined;
  const percent = download?.total ? Math.min(100, Math.floor(100 * download.received / download.total)) : undefined;
  const value = download || progress.stage === "connecting" ? percent : 100;

  return <div className="download-status">
    <div className="download-summary">
      {progress.stage === "complete" ? <Check size={15}/> : <LoaderCircle className="spin" size={15}/>}
      <span role="status">{label}</span>
      {download && <small>{formatBytes(download.received)}
        {download.total ? ` / ${formatBytes(download.total)} · ${percent}%` : ""}</small>}
    </div>
    <div className="download-track" role="progressbar" aria-label={label} aria-valuenow={value}>
      <div style={{ width: value === undefined ? undefined : `${value}%` }}/>
    </div>
  </div>;
}
const defaultRegistry = "https://beam.x21labs.com/plugins/catalog.json";

const managementActions = [
  { id: "reset", label: "Reset to Defaults", Icon: RotateCcw },
  { id: "restore", label: "Restore Bundled", Icon: Undo2 },
  { id: "uninstall", label: "Uninstall", Icon: Trash2 },
] as const;

type ManagementAction = typeof managementActions[number]["id"];

function actionsForPlugin(plugin: ModuleInfo) {
  return managementActions.filter(({ id }) =>
    id === "reset" || (plugin.source !== "builtin" && (id === "uninstall" || plugin.overriding_bundled))
  );
}

function ManagementDialog({ state, target, action, close, trigger, done }: {
  state: State;
  target: ModuleInfo;
  action: ManagementAction;
  close: () => void;
  trigger: React.RefObject<HTMLButtonElement | null>;
  done: (notice: string) => void;
}) {
  const [purge, setPurge] = useState(false);
  const [pending, setPending] = useState(false);
  const { id, name } = target;
  const reset = action === "reset";
  const restore = action === "restore";
  const busy = pending || state.busy;
  async function confirm() {
    if (busy) return;
    setPending(true);
    const success = reset ? await state.update({ kind: "reset", id })
      : await state.uninstallPlugin(id, !restore && purge, !restore);
    setPending(false);
    if (success) {
      close();
      done(reset ? name + " defaults restored." : restore ? "Bundled " + name + " restored." : name + " uninstalled.");
    }
  }
  return <ConfirmDialog
    title={reset ? `Reset ${name} to defaults?` : restore ? `Restore bundled ${name}?` : `Uninstall ${name}?`}
    description={reset ? id === "quicklinks"
      ? "This enables Quicklinks, restores Wikipedia (wiki) and resets search settings. All saved links will be enabled and their other aliases cleared. Links, icons and prompts are kept. Unsaved edits will be discarded."
      : "This enables the plugin and restores its original settings and command aliases. Saved data and files are kept."
      : restore ? "Remove the override and keep your saved data."
      : "Remove the plugin from Beam. Keep saved data for a future reinstall or delete it permanently."}
    confirmLabel={reset ? "Reset to Defaults" : restore ? "Restore Bundled" : "Uninstall"}
    busy={busy} error={state.error} returnFocus={trigger} onCancel={() => { close(); state.setError(""); }}
    onConfirm={() => void confirm()}>
    {action === "uninstall" && <div className="plugin-purge-option"><span>Also delete saved data</span>
      <Switch aria-label="Also delete saved data" checked={purge} disabled={busy} onCheckedChange={setPurge} />
    </div>}
  </ConfirmDialog>;
}

function InstalledRow({ item, state, update, open, ask }: {
  item: ModuleInfo;
  state: State;
  update?: Entry;
  open: (configure: boolean) => void;
  ask: (action: ManagementAction, button: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const busy = state.busy || saving;
  const builtIn = item.source === "builtin";
  return <div className="manager-row" data-disabled={!item.enabled || undefined}>
    <button className="manager-summary" onClick={() => open(false)} title={item.description}>
      <PluginIcon icon={item.icon} pluginId={item.id} />
      <strong>{item.name}</strong>
      {builtIn ? <Badge>Built-in</Badge> : item.version && <small>v{item.version}</small>}
    </button>
    {update && <Button className="plugin-update" disabled={busy} title={"Update to v" + update.version}
      aria-label={`Update ${item.name} to ${update.version}`} onClick={() => void state.installFromCatalog(update)}>Update</Button>}
    <Switch checked={item.enabled} aria-label={"Enable " + item.name} disabled={busy}
      onCheckedChange={async enabled => {
        setSaving(true);
        await state.update({ kind: "toggle", id: item.id, enabled });
        setSaving(false);
      }} />
    <Menu.Root>
      <Menu.Trigger ref={trigger} aria-label={"Manage " + item.name} disabled={busy} className="icon-button">
        <Ellipsis size={16} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={4} className="manager-positioner">
          <Menu.Popup className="manager-menu">
            <Menu.Item onClick={() => open(true)}><Settings2 size={14}/> Settings</Menu.Item>
            {actionsForPlugin(item).map(({ id, label, Icon }) => (
              <Menu.Item key={id} className={id === "uninstall" ? "danger" : undefined}
                onClick={() => ask(id, trigger.current)}>
                <Icon size={14}/> {label}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  </div>;
}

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
  const [checked, setChecked] = useState(false);
  const batching = !!state.transfer?.position;
  const [selected, setSelected] = useState<Entry | ModuleInfo>();
  const request = useRef(0);
  const builtin = module?.source === "builtin";
  const [tab, setTab] = useState("installed");
  const [queries, setQueries] = useState<Record<string, string>>({});
  const [configure, setConfigure] = useState(false);
  const [dialog, setDialog] = useState<{target: ModuleInfo; action: ManagementAction}>();
  const [notice, setNotice] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const modules = state.settings?.modules ?? [];
  const versions = JSON.stringify(modules.map(m => [m.id, m.version, m.source]));
  const installed = tab === "installed";
  const query = queries[tab] ?? "";
  const matches = (item: ModuleInfo | Entry) =>
    [item.name, item.description, item.id].join(" ").toLowerCase().includes(query.trim().toLowerCase());
  const localItems = modules.filter(matches).sort((a, b) =>
    Number(b.source === "builtin") - Number(a.source === "builtin") || a.name.localeCompare(b.name));
  const available = catalog?.filter(matches) ?? [];
  const updates = availableUpdates(modules, error ? [] : catalog ?? []);
  const failedIds = new Set(state.summary?.failed.map(item => item.id));
  const retry = [...updates.values()].filter(item => failedIds.has(item.id));
  const pending = state.busy || loading || !state.settings;

  useEffect(() => {
    if (!checked) return;
    const timeout = window.setTimeout(() => setChecked(false), 3500);
    return () => window.clearTimeout(timeout);
  }, [checked]);

  function open(item: Entry | ModuleInfo, settings = false) {
    const container = list.current?.closest(".preferences-content");
    scroll.current = container?.scrollTop ?? 0;
    container?.scrollTo(0, 0);
    state.setError("");
    setNotice("");
    setConfigure(settings);
    setSelected(item);
  }
  useLayoutEffect(() => {
    if (!selected) list.current?.closest(".preferences-content")?.scrollTo(0, scroll.current);
  }, [selected]);

  const refresh = useCallback(async (manual = false) => {
    const token = ++request.current;
    setChecked(false);
    setLoading(true);
    setError("");
    try {
      const url = await commands.pluginRegistry();
      if (token !== request.current) return;
      setRegistry(url);
      const result = await commands.fetchPluginCatalog();
      if (token === request.current) {
        cacheCatalogIcons(result.plugins);
        setCatalog(result.plugins);
        setChecked(manual);
      }
    } catch (reason) {
      if (token === request.current) setError(errorMessage(reason));
    } finally {
      if (token === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!builtin && !batching && state.settings) void refresh();
    return () => { request.current++; };
  }, [refresh, builtin, batching, versions, !!state.settings]);

  function checkForUpdates() {
    setNotice("");
    state.setError("");
    state.clearSummary();
    void refresh(true);
  }

  function updatePlugins(entries: Entry[]) {
    setNotice("");
    setChecked(false);
    void state.updateAll(entries);
  }

  async function saveRegistry() {
    if (draft === undefined) return;
    try {
      setLoading(true);
      await commands.setPluginRegistry(draft);
      cacheCatalogIcons([]);
      state.setError("");
      state.clearSummary();
      setDraft(undefined);
      setCatalog(undefined);
      await refresh();
    } catch (reason) {
      setError(errorMessage(reason));
      setLoading(false);
    }
  }

  const detail = module ?? selected;
  if (detail) {
    const local = state.settings?.modules.find(item => item.id === detail.id);
    return <PluginDetails key={detail.id} state={state} fallback={detail} module={local}
      entry={local?.source === "builtin" ? undefined : catalog?.find(item => item.id === detail.id)}
      configure={!browse || configure} back={() => { setSelected(undefined); if (!browse) onBrowse(); }}
      retain={() => setSelected(detail)} />;
  }
  if (!browse) return <Button variant="ghost" onClick={onBrowse}>Plugins</Button>;
  return <div className="plugin-page" ref={list}>
    <div className="preferences-header preferences-header-row plugin-header">
      <h1>Plugins</h1>
      <div className="plugin-header-actions">
        <Button variant="ghost" disabled={pending} onClick={checkForUpdates}>
          <RefreshCw size={13} className={loading ? "spin" : undefined} />
          {loading ? "Checking…" : "Check for Updates"}
        </Button>
        {updates.size > 0 && <Button className="plugin-update-all" disabled={pending}
          onClick={() => updatePlugins([...updates.values()])}>Update All ({updates.size})</Button>}
        <Button disabled={state.busy} onClick={() => void state.installFromFile()}>
          <PackagePlus size={14} /> Install from File…
        </Button>
      </div>
    </div>
    <Tabs.Root value={tab} onValueChange={value => { setTab(String(value)); setNotice(""); }}>
      <div className="manager-toolbar">
        <Tabs.List aria-label="Plugin lists" className="manager-tabs">
          <Tabs.Tab value="installed">Installed <span>{modules.length}</span></Tabs.Tab>
          <Tabs.Tab value="registry">Registry</Tabs.Tab>
        </Tabs.List>
        <label className="manager-search"><Search size={14}/>
          <Input type="search" placeholder="Search plugins…" aria-label="Search plugins"
            value={query} onChange={event => setQueries({...queries, [tab]:event.target.value})}/>
        </label>
        {!installed && <Button variant="ghost" disabled={state.busy} aria-label="Registry settings" title="Registry settings"
          onClick={() => setDraft(draft === undefined ? registry ?? "" : undefined)}><Settings2 size={15}/></Button>}
      </div>
      {state.error && !dialog && <Alert>{state.error}</Alert>}
      {notice && <p role="status">{notice}</p>}
      {error && <Alert>{error} <Button variant="ghost" disabled={pending} onClick={checkForUpdates}>Retry</Button></Alert>}
      {checked && !state.busy && <p className="plugin-update-note" role="status">
        {updates.size ? `${updates.size} update${updates.size === 1 ? "" : "s"} available` : "All plugins are up to date"}
      </p>}
      {state.summary && <div className="plugin-update-note">
        <div role="status">{state.summary.label}</div>
        {state.summary.failed.length > 0 && <>
          {state.summary.failed.map(item => <div key={item.id}><strong>{item.name}</strong> — {item.message}</div>)}
          {!!retry.length && <Button disabled={pending} onClick={() => updatePlugins(retry)}>Retry Failed</Button>}
          <Button variant="ghost" onClick={state.clearSummary}>Dismiss</Button>
        </>}
      </div>}
      <Tabs.Panel value="installed">
        {!state.settings && !state.error && <p>Loading installed plugins…</p>}
        {state.settings && !localItems.length && <p>No matching installed plugins.</p>}
        <div className="preference-card manager-list">{localItems.map(item =>
          <InstalledRow key={item.id} item={item} state={state}
            update={loading ? undefined : updates.get(item.id)}
            open={settings => open(item, settings)}
            ask={(action, button) => {
              state.setError("");
              trigger.current = button;
              setDialog({target:item, action});
            }} />
        )}</div>
        {!!state.settings?.plugin_errors.length && <details className="plugin-load-issues">
          <summary><TriangleAlert size={13}/> Plugin Load Issues ({state.settings.plugin_errors.length})</summary>
          <ul>{state.settings.plugin_errors.map(({folder,message}) =>
            <li key={folder}><strong>{folder}</strong> {message}</li>)}</ul>
        </details>}
      </Tabs.Panel>
      <Tabs.Panel value="registry">
        {draft !== undefined && <div className="registry-controls">
        <form onSubmit={event => { event.preventDefault(); void saveRegistry(); }}>
        <label>Plugin registry URL
          <Input type="url" disabled={state.busy} autoFocus placeholder={defaultRegistry} value={draft}
            onChange={event => setDraft(event.target.value)} />
        </label>
        <span>Leave blank to use the x21labs registry. Only use sources you trust.</span>
        <div className="plugin-actions">
          <Button type="button" variant="ghost" onClick={() => setDraft(undefined)}>Cancel</Button>
          <Button type="submit" disabled={pending}>Save</Button>
        </div>
        </form></div>}
        {loading && !catalog && <p>Loading registry…</p>}
        {!loading && !error && !available.length && <p>{query ? "No matching plugins." : "No plugins in this registry."}</p>}
        <div className="preference-card manager-list">{available.map(entry => {
          const local = modules.find(item => item.id === entry.id);
          const action = local ? updates.has(entry.id) ? "Update" : null : "Install";
          return <div className="manager-row registry-row" key={entry.id}>
            <button className="manager-summary" onClick={() => open(entry)}>
              <PluginIcon icon={entry.icon} pluginId={entry.id} />
              <span><strong>{entry.name}</strong> <small>v{entry.version}</small>
                <small className="manager-description" title={entry.description}>{entry.description}</small></span>
            </button>
            {action ? <Button disabled={state.busy || loading || !!error}
              onClick={() => void state.installFromCatalog(entry)}>{action}</Button> : <small>Installed</small>}
          </div>;
        })}</div>
      </Tabs.Panel>
    </Tabs.Root>
    <DownloadStatus transfer={state.transfer}/>
    {dialog && <ManagementDialog {...dialog} state={state} trigger={trigger} close={() => setDialog(undefined)} done={setNotice}/>}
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
  const [tab, setTab] = useState<"overview" | "commands" | "settings">(configure && module ? "settings" : "overview");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<ManagementAction>();
  const [resetVersion, setResetVersion] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const showOverview = !module || tab === "overview" || (tab === "commands" && !module.commands.length);
  const canInstall = entry && (!module || isPluginUpdate(module, entry));
  const fields = module?.fields ?? [];
  const native = module?.source === "builtin" ? presentations[id] : undefined;
  const [template, setTemplate] = useState<Quicklink>();
  const visible = fields.filter(field => !native?.hidden?.(field, fields));
  const groups = Array.from(new Set(visible.map(field => field.group)));
  const [local, setLocal] = useState<PluginShowcase_Serialize | null>();
  useEffect(() => {
    if (!module || module.source === "builtin" || !showOverview) return;
    let active = true;
    commands.pluginShowcase(id).then(data => {
      if (active) setLocal(data);
    }).catch(() => { if (active) setLocal(null); });
    return () => { active = false; };
  }, [id, module?.source, version, showOverview]);
  const showcase = module && local ? local : entry;
  const current = module && localCommands(module);
  const items = current?.map(command => ({
    ...command,
    subtitle: showcase?.commands.find(item => item.id ? item.id === command.id : item.name === command.name)?.subtitle,
  })) ?? entry?.commands ?? [];

  const catalogExamples = showcase?.examples.map(example =>
    current ? localExample(example, showcase.commands, current) : example) ?? [];
  const featured = module?.search_example;
  const examples = featured
    ? [featured, ...catalogExamples.filter(item => item.input !== featured.input)]
    : catalogExamples.length ? catalogExamples : items.length
      ? [{input: items[0].alias || items[0].shortcuts[0] || items[0].name, description: "Press Enter to open " + items[0].name + "."}]
      : [];

  return <div className="plugin-page">
    <Button variant="ghost" onClick={back}><ChevronLeft size={14}/> Plugins</Button>
    <header className="showcase-header">
      <PluginIcon icon={icon} pluginId={id} />
      <div>
        <div className="plugin-page-meta">
          <h1>{name}</h1>
          {module && <Badge accent={module.enabled}>{sourceLabel(module)}</Badge>}
          {module && !module.enabled && <span>Disabled</span>}
          {version && <span>v{version}</span>}
        </div>
        <p>{description}</p>
      </div>
      {canInstall && <Button disabled={busy} onClick={() => {
        setNotice("");
        void state.installFromCatalog(entry);
      }}><CloudDownload size={14} />{module ? entry.action : "Install"}</Button>}
    </header>
    <DownloadStatus transfer={state.transfer}/>
    {notice && <p role="status">{notice}</p>}
    {error && !action && <Alert>{error}</Alert>}
    {module && <div className="showcase-tabs">
      <button aria-pressed={showOverview} onClick={() => setTab("overview")}>Overview</button>
      {module.commands.length > 0 && <button aria-pressed={tab === "commands"} onClick={() => setTab("commands")}>Commands</button>}
      <button aria-pressed={tab === "settings"} onClick={() => setTab("settings")}>Settings</button>
    </div>}
    {showOverview ? <>
      <PluginGallery previews={native?.previews ?? (showcase?.previews.length ? showcase.previews : entry?.previews ?? [])} classes={{
        gallery: "showcase-gallery", frame: "showcase-frame", options: "showcase-options",
      }}/>
      {native && module && <native.Overview state={state} module={module} add={link => {
        setTemplate(link);
        setTab("settings");
      }} />}
      {!native && (module && !module.enabled
        ? <p className="plugin-about">Enable {name} in Settings to try it in Beam.</p>
        : <CommandHints examples={examples} installed={!!module} />)}
      {!native && module && visible.length > 0 && <section className="plugin-section">
        <div className="scope-section-header">
          <h2 className="preferences-section-label">Customization</h2>
          <button className="text-button" onClick={event => {
            event.currentTarget.closest(".preferences-content")?.scrollTo(0, 0);
            setTab("settings");
          }}>Edit Settings →</button>
        </div>
        <div className="preference-card">{visible.map(({ key, label, value, control }) =>
          <div className="plugin-row" key={key}>
            <span>{label}</span>
            <span className="plugin-setting-value">{control.kind === "toggle" ? (value === "true" ? "On" : "Off") : value}</span>
          </div>
        )}</div>
      </section>}
      {showcase?.about && <p className="plugin-about">{showcase.about}</p>}
      {(items.length > 1 || items[0]?.shortcuts.length > 0) && <section className="plugin-section">
        <div className="scope-section-header">
          <h2 className="preferences-section-label">Commands</h2>
          {module && <button className="text-button" onClick={event => {
            event.currentTarget.closest(".preferences-content")?.scrollTo(0, 0);
            setTab("commands");
          }}>Edit Commands →</button>}
        </div>
        <div className="preference-card">{items.map(item => <div key={item.name} className="plugin-row command-info">
          <span>{item.name}<small>{item.subtitle}</small></span>
          <div className="command-shortcuts">{[item.alias, ...item.shortcuts].filter(Boolean)
            .map(shortcut => <kbd key={shortcut}>{shortcut}</kbd>)}</div>
        </div>)}</div>
      </section>}
      {permissions.length > 0 && <section className="plugin-section">
        <h2 className="preferences-section-label">Permissions</h2>
        <p className="plugin-about">{permissions.map(permissionLabel).join(" · ")}</p>
      </section>}
    </> : tab === "commands" ? <CommandAliases state={state} module={module} /> : <>
      <div className="preference-card"><div className="plugin-row"><span>Enable {name}</span>
        <Switch aria-label={"Enable " + name} checked={module.enabled} disabled={busy}
          onCheckedChange={enabled => void update({ kind: "toggle", id, enabled })} />
      </div></div>
      {module.enabled && module.network_domains.map(domain =>
        <NetworkGrant key={id + module.plugin_revision + domain} module={module} domain={domain} />)}
      {permissions.includes("notes:folder") && <NotesFolder key={id} id={id} searchable={module.searchable_content}/>}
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
      <section className="plugin-section">
        <h2 className="preferences-section-label">Management</h2>
        <div className="preference-card plugin-management">
          {actionsForPlugin(module).map(({ id, label, Icon }) => (
            <Button key={id} variant="ghost" className="plugin-row" data-action={id} disabled={busy}
              onClick={event => {
                trigger.current = event.currentTarget;
                setNotice("");
                state.setError("");
                if (id !== "reset") retain();
                setAction(id);
              }}>
              <Icon size={15} aria-hidden="true" />{label}
            </Button>
          ))}
        </div>
      </section>
    </>}
    {action && module && <ManagementDialog state={state} target={module} action={action} trigger={trigger}
      close={() => setAction(undefined)} done={message => {
        if (action === "reset") {
          setTemplate(undefined);
          setResetVersion(version => version + 1);
        } else setTab("overview");
        setNotice(message);
      }} />}
  </div>;
}

function NetworkGrant({ module, domain }: { module: ModuleInfo; domain: string }) {
  const [connected, setConnected] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const oauth = module.oauth?.domain === domain ? module.oauth : null;

  async function change(operation: "status" | "save" | "remove" | "oauth") {
    setBusy(true);
    setError("");
    try {
      setConnected(await commands.pluginNetworkGrant(module.id, module.plugin_revision, domain,
        operation, operation === "save" ? token.trim() : ""));
      setToken("");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void change("status"); }, []);

  return <section className="plugin-section">
    <h2 className="preferences-section-label">Network access</h2>
    <div className="preference-card">
      <div className="plugin-row">
        <span>{domain}<small>{connected ? "Allowed for this version" : "Allow requests to this domain"}</small></span>
        {connected ? <Button disabled={busy} onClick={() => void change("remove")}>Disconnect</Button> : <>
          <Input type="password" autoComplete="off" disabled={busy} aria-label={"Bearer token for " + domain}
            placeholder="Optional bearer token" value={token} onChange={e => setToken(e.target.value)} />
          <Button disabled={busy} onClick={() => void change("save")}>{token.trim() ? "Save and allow" : "Allow"}</Button>
        </>}
      </div>
      {oauth && !connected && <div className="plugin-row">
        <span>Sign in via {new URL(oauth.authorizeUrl).hostname}
          <small>Exchange at {new URL(oauth.tokenUrl).hostname} · {oauth.scopes.join(", ")}</small>
        </span>
        <Button disabled={busy} onClick={() => void change("oauth")}>Sign in</Button>
      </div>}
    </div>
    {error && <Alert>{error}</Alert>}
  </section>;
}

function NotesFolder({ id, searchable }: { id: string; searchable: boolean }) {
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = () => void commands.notesFolder(id, "status").then(setPath, reason => setError(errorMessage(reason)));
    refresh();
    const stop = listen("beam://notes-changed", refresh);
    return () => { void stop.then(remove => remove()); };
  }, [id]);
  async function change(action: "disconnect" | "choose") {
    setBusy(true);
    setError("");
    try {
      const next = await commands.notesFolder(id, action);
      if (next || action === "disconnect") setPath(next);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return <section className="plugin-section">
    <h2 className="preferences-section-label">Notes folder</h2>
    <div className="preference-card notes-folder">
      <div className="notes-folder-path">
        <FolderOpen size={17} aria-hidden="true" />
        <span>{path ? displayPath(path) : "No folder connected"}</span>
      </div>
      <div className="notes-folder-actions">
        <Button disabled={busy} onClick={() => void change("choose")}>
          <FolderInput size={14} /> {path ? "Change folder" : "Choose folder"}
        </Button>
        {path && <Button variant="ghost" disabled={busy} onClick={() => void change("disconnect")}>
          <Unplug size={14} /> Disconnect
        </Button>}
      </div>
    </div>
    <p className="plugin-section-hint">{searchable
      ? "Beam searches Markdown filenames, folders, tags and content here and in subfolders."
      : "This plugin can read and edit Markdown in this folder and its subfolders."}
      {path && " Disconnecting leaves your files in place."}</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
