import { PluginGallery } from "../packages/plugin-gallery";
import { Tabs } from "@base-ui/react/tabs";
import { CommandHints } from "./CommandHints";
import type { State, Transfer } from "./plugins/usePlugins";
import { availableUpdates, isPluginUpdate } from "./plugins/updates";
import { activationConflict, localCommands, localExample } from "./plugins/aliases";
import { CommandAliases } from "./plugins/CommandAliases";
import { presentations } from "./plugins/native";
import { formatBytes } from "./formatBytes";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { NewProfile } from "./plugins/NewProfile";
import { ConnectionProfiles } from "./plugins/ConnectionProfiles";
import { endpointBase, resolveEndpoint } from "./plugins/endpoint";
import { PluginAccess, Permissions } from "./plugins/PluginAccess";
import { ArrowUpRight, Check, LoaderCircle, ChevronLeft, Search, Settings2, Undo2, CloudDownload, PackagePlus, RefreshCw, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import {
  commands,
  type CatalogPlugin_Serialize,
  type PluginShowcase_Serialize,
  type Field,
  type ModuleInfo,
  type Quicklink,
} from "./bindings";
import { errorMessage } from "./preferences-client";
import { cacheCatalogIcons } from "./plugins/catalogIcons";
import { PluginIcon } from "./PluginIcon";
import { Alert, Badge, Button, MenuItem, OverflowMenu, ConfirmDialog, Input, Select, Switch } from "./ui/controls";
import { AI_CHAT_ID } from "./ai/access";
import { AgentSettings, AgentTools } from "./ai/AgentSettings";

function sourceLabel(module: ModuleInfo): string {
  if (module.source === "bundled") return "Bundled Plugin";
  if (module.source === "user") {
    return module.overriding_bundled ? "Override" : "Installed Plugin";
  }
  return "Built-in";
}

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

function BaseUrl({ field, suffix, save, disabled }: {
  field: Field; suffix: string; save: (value: string) => void; disabled: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  const [rejected, setRejected] = useState(false);
  const value = endpointBase(field.value, suffix);
  return <div className="plugin-row" data-endpoint>
    <label>{field.label}
      <Input aria-label={field.label} value={draft ?? value} disabled={disabled} type="url"
        autoCapitalize="off" autoComplete="off" spellCheck={false}
        placeholder="https://example.com/v1" onChange={event => {
          setRejected(false);
          setDraft(event.target.value);
        }}
        onBlur={() => {
          if (draft === undefined) return;
          const request = draft.trim() === value ? field.value : resolveEndpoint(draft, suffix);
          setRejected(!request);
          if (request && request !== field.value) save(request);
          setDraft(undefined);
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { event.preventDefault(); setDraft(undefined); }
        }}/>
    </label>
    {rejected && <small role="alert">Invalid URL. Beam kept the previous address.</small>}
  </div>;
}

function Setting({ field, save, disabled }: { field: Field; save: (value: string) => void; disabled: boolean }) {
  const { label, value, control } = field;
  return (
    <div className="plugin-row" data-endpoint={control.kind === "endpoint" || control.kind === "proxy" || undefined}>
      <span>{label}
        {control.kind === "endpoint" && <small>Use the complete URL. HTTP sends messages and API keys without encryption.</small>}
        {control.kind === "proxy" && <small>Use HTTP or HTTPS without credentials. Local loopback requests always connect directly.</small>}
        {field.key === "network.proxy" && <small>Automatic uses system settings. Direct bypasses proxies.</small>}
      </span>
      {control.kind === "toggle" ?
        <Switch aria-label={label} checked={value === "true"} disabled={disabled}
          onCheckedChange={(checked) => save(String(checked))} /> :
        control.kind === "select" ?
          <Select label={label} options={control.options} value={value} onChange={save} disabled={disabled} /> :
          <Editable label={label} value={value} save={save} disabled={disabled}
            placeholder={control.kind === "proxy" ? "http://127.0.0.1:8080" : undefined}
            range={control.kind === "number" ? control : undefined} />}
    </div>
  );
}

type Entry = CatalogPlugin_Serialize;

function PluginIssue({ state, id }: { state: State; id?: string }) {
  return <>
    {state.error && <Alert>{state.error}
      <Button variant="ghost" onClick={() => state.setError("")}>Dismiss</Button>
    </Alert>}
    {state.transfers.map(({ entry, progress }) => progress.stage === "failed" && (!id || id === entry.id) &&
      <Alert key={entry.id}>{progress.message}
        <Button variant="ghost" disabled={!state.canDownload(entry.id)}
          onClick={() => void state.installFromCatalog(entry)}>Retry</Button>
        <Button variant="ghost" onClick={() => state.dismissTransfer(entry.id)}>Dismiss</Button>
      </Alert>)}
  </>;
}

function DownloadStatus({ transfers }: { transfers: Transfer[] }) {
  const visible = transfers.filter(t => !["finished", "failed"].includes(t.progress.stage));
  if (!visible.length) return null;
  const batch = transfers.filter(t => t.batch);
  const queued = visible.filter(t => t.progress.stage === "queued");
  const running = visible.filter(t => t.progress.stage !== "queued");
  const counts = [
    batch.length > 1 && `${batch.filter(t => t.progress.stage === "finished").length} of ${batch.length} updates processed`,
    queued.length === 1 ? `Queued · ${queued[0].entry.name}` : queued.length > 1 && `${queued.length} queued`,
  ].filter(Boolean).join(" · ");
  return <div className="download-status">
    {counts && <small role="status" title={queued.map(t => t.entry.name).join(", ")}>{counts}</small>}
    {running.map(transfer => <DownloadRow key={transfer.entry.id} transfer={transfer} />)}
  </div>;
}

function DownloadRow({ transfer }: { transfer: Transfer }) {
  const { entry, progress } = transfer;
  if (progress.stage === "finished" || progress.stage === "failed" || progress.stage === "queued") return null;
  const { name } = entry;
  const update = entry.action === "Update";
  const labels = {
    connecting: `Connecting to registry for ${name}…`,
    downloading: `Downloading ${name}`,
    verifying: `Verifying ${name}…`,
    installing: `${update ? "Updating" : "Installing"} ${name}…`,
    complete: `${name} ${update ? "updated" : "installed"}`,
  };
  const label = labels[progress.stage];
  const download = progress.stage === "downloading" ? progress : undefined;
  const percent = download?.total ? Math.min(100, Math.floor(100 * download.received / download.total)) : undefined;
  const value = download || progress.stage === "connecting" ? percent : 100;

  return <div>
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

async function openSettingsAction(state: State, plugin: ModuleInfo) {
  state.setError("");
  try {
    await commands.openPluginSettingsAction(plugin.id, plugin.plugin_revision);
  } catch (reason) {
    state.setError(errorMessage(reason));
  }
}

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
  const conflict = activationConflict(state.settings, item);
  return <div className="manager-row" data-disabled={!item.enabled || undefined}>
    <button className="manager-summary" onClick={() => open(false)} title={item.description}>
      <PluginIcon icon={item.icon} pluginId={item.id} />
      <strong>{item.name}</strong>
      {builtIn ? <Badge>Built-in</Badge> : item.version && <small>v{item.version}</small>}
    </button>
    {update && <Button className="plugin-update" disabled={saving || !state.canDownload(item.id)} title={"Update to v" + update.version}
      aria-label={`Update ${item.name} to ${update.version}`} onClick={() => void state.installFromCatalog(update)}>Update</Button>}
    {conflict && <Button variant="ghost" disabled={busy} title={conflict.issue}
      onClick={() => open(true)}>Fix alias</Button>}
    <Switch checked={item.enabled} aria-label={"Enable " + item.name} disabled={busy}
      onCheckedChange={async enabled => {
        if (enabled && conflict) return open(true);
        setSaving(true);
        await state.update({ kind: "toggle", id: item.id, enabled });
        setSaving(false);
      }} />
    <OverflowMenu trigger={trigger} label={"Manage " + item.name} disabled={busy}>
      <MenuItem onClick={() => open(true)}><Settings2 size={14}/> Settings</MenuItem>
      {item.settings_action && <MenuItem disabled={!item.enabled}
        onClick={() => void openSettingsAction(state, item)}>
        <ArrowUpRight size={14}/> {item.settings_action.label}
      </MenuItem>}
      {actionsForPlugin(item).map(({ id, label, Icon }) => (
        <MenuItem key={id} className={id === "uninstall" ? "danger" : undefined}
          onClick={() => ask(id, trigger.current)}>
          <Icon size={14}/> {label}
        </MenuItem>
      ))}
    </OverflowMenu>
  </div>;
}

export function PluginBrowser({ state, module, browse, onBrowse, showToast, openTools }: {
  openTools?: boolean;
  showToast: (message: string) => void;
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
  const pauseRefresh = state.downloading && !!catalog;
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
  const localItems = modules.filter(item => item.id !== AI_CHAT_ID && matches(item)).sort((a, b) =>
    Number(b.source === "builtin") - Number(a.source === "builtin") || a.name.localeCompare(b.name));
  const available = catalog?.filter(matches) ?? [];
  const updates = availableUpdates(modules, error ? [] : catalog ?? []);
  const failedIds = new Set(state.summary?.failed.map(item => item.id));
  const remaining = [...updates.values()].filter(item => state.canDownload(item.id));
  const retry = remaining.filter(item => failedIds.has(item.id));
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
    if (!builtin && !pauseRefresh && state.settings) void refresh();
    return () => { request.current++; };
  }, [refresh, builtin, pauseRefresh, versions, !!state.settings]);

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
      for (const { entry } of state.transfers) state.dismissTransfer(entry.id);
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
    return <PluginDetails showToast={showToast} key={detail.id} state={state} fallback={detail} module={local}
      entry={local?.source === "builtin" ? undefined : catalog?.find(item => item.id === detail.id)}
      openTools={openTools} configure={!browse || configure} back={() => { setSelected(undefined); if (!browse) onBrowse(); }}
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
        {remaining.length > 0 && <Button className="plugin-update-all" disabled={loading || state.batching}
          onClick={() => updatePlugins(remaining)}>Update All ({remaining.length})</Button>}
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
      {!dialog && <PluginIssue state={state}/>}
      {notice && <p role="status">{notice}</p>}
      {error && <Alert>{error} <Button variant="ghost" disabled={pending} onClick={checkForUpdates}>Retry</Button></Alert>}
      {checked && !state.busy && <p className="plugin-update-note" role="status">
        {updates.size ? `${updates.size} update${updates.size === 1 ? "" : "s"} available` : "All plugins are up to date"}
      </p>}
      {state.summary && <div className="plugin-update-note">
        <div role="status">{state.summary.label}</div>
        {state.summary.failed.length > 0 && <>
          {state.summary.failed.map(item => <div key={item.id}><strong>{item.name}</strong> — {item.message}</div>)}
          {!!retry.length && <Button disabled={loading || state.batching} onClick={() => updatePlugins(retry)}>Retry Failed</Button>}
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
            {action ? <Button disabled={!state.canDownload(entry.id) || loading || !!error}
              onClick={() => void state.installFromCatalog(entry)}>{action}</Button> : <small>Installed</small>}
          </div>;
        })}</div>
      </Tabs.Panel>
    </Tabs.Root>
    <DownloadStatus transfers={state.transfers}/>
    {dialog && <ManagementDialog {...dialog} state={state} trigger={trigger} close={() => setDialog(undefined)} done={setNotice}/>}
  </div>;
}

function PluginDetails({ state, fallback, module, entry, configure, back, retain, showToast, openTools }: {
  openTools?: boolean;
  showToast: (message: string) => void;
  state: State;
  fallback: Entry | ModuleInfo;
  module?: ModuleInfo;
  entry?: Entry;
  configure: boolean;
  back: () => void;
  retain: () => void;
}) {
  const { update, busy } = state;
  const plugin = module ?? entry ?? fallback;
  const { id, name, icon, description, version, permissions } = plugin;
  const conflict = module && activationConflict(state.settings, module);
  const [tab, setTab] = useState<"overview" | "commands" | "settings" | "tools">(
    openTools && id === AI_CHAT_ID ? "tools" :
    (!configure && id !== AI_CHAT_ID) || !module ? "overview" : conflict && !conflict.link ? "commands" : "settings");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<ManagementAction>();
  const [resetVersion, setResetVersion] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const showOverview = !module || tab === "overview" || (tab === "commands" && !module.commands.length);
  const canInstall = entry && (!module || isPluginUpdate(module, entry));
  const fields = module?.fields ?? [];
  const native = module?.source === "builtin" ? presentations[id] : undefined;
  const [template, setTemplate] = useState<Quicklink | undefined>(configure ? conflict?.link : undefined);
  const profileField = fields.find(field => field.control.kind === "profiles");
  const profile = profileField?.control.kind === "profiles" ? profileField.control : undefined;
  const profileId = profile?.id;
  const firstProfile = profile?.options.length === 0;
  const [creating, setCreating] = useState(false);
  useEffect(() => { setCreating(false); }, [tab, module?.plugin_revision]);
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), [profileId]);
  function notify(message: string) {
    window.clearTimeout(toastTimer.current);
    showToast(message);
  }
  async function saveField(field: Field, value: string) {
    if (profileId && field.value === value.trim()) return;
    const saved = await update({ kind: "set", id, profile_id: profileId, key: field.key, value });
    if (saved && profileId) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => showToast("Profile updated"), 350);
    }
  }
  const customProxy = fields.some(field => field.key === "network.proxy" && field.value === "Custom");
  const visible = fields.filter(field => !native?.hidden?.(field, fields) && (field.control.kind !== "proxy" || customProxy));
  const settings = visible.filter(field => field !== profileField);
  const groups = Array.from(new Set(settings.map(field => field.group)));
  const keyGroup = settings.find(field => field.key === profile?.summary_preference)?.group
    ?? settings.find(field => field.control.kind === "endpoint")?.group;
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
    {id !== AI_CHAT_ID && <Button variant="ghost" onClick={back}><ChevronLeft size={14}/> Plugins</Button>}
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
      {canInstall && <Button disabled={!state.canDownload(id)} onClick={() => {
        setNotice("");
        void state.installFromCatalog(entry);
      }}><CloudDownload size={14} />{module ? entry.action : "Install"}</Button>}
    </header>
    <DownloadStatus transfers={state.transfers.filter(t => t.entry.id === id)}/>
    {notice && <p role="status">{notice}</p>}
    {!action && !creating && !firstProfile && <PluginIssue state={state} id={id}/>}
    {conflict && tab !== "commands" && <Alert>{conflict.issue}
      {!conflict.link && <Button variant="ghost" onClick={() => setTab("commands")}>Edit alias</Button>}
    </Alert>}
    {module && <div className="showcase-tabs">
      <button aria-pressed={showOverview} onClick={() => setTab("overview")}>Overview</button>
      {module.commands.length > 0 && <button aria-pressed={tab === "commands"} onClick={() => setTab("commands")}>Commands</button>}
      <button aria-pressed={tab === "settings"} onClick={() => setTab("settings")}>Settings</button>
      {id === AI_CHAT_ID && <button aria-pressed={tab === "tools"} onClick={() => setTab("tools")}>Tools</button>}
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
      {!native && module && !firstProfile && visible.length > 0 && <section className="plugin-section">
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
            <span className="plugin-setting-value">{control.kind === "toggle" ? (value === "true" ? "On" : "Off")
              : control.kind === "endpoint" && profile ? endpointBase(value, profile.endpoint_suffix) : value}</span>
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
      <Permissions permissions={permissions} update={module && canInstall ? entry?.permissions : undefined}/>
    </> : tab === "tools" ? <AgentTools enabled={module.enabled}/> : tab === "commands" ? <CommandAliases state={state} module={module} /> : <>
      <div className="preference-card"><div className="plugin-row"><span>Enable {name}</span>
        <Switch aria-label={"Enable " + name} checked={module.enabled} disabled={busy || creating || !!conflict}
          onCheckedChange={enabled => void update({ kind: "toggle", id, enabled })} />
      </div></div>
      {native && <native.Settings key={resetVersion} module={module} state={state} initial={template} clear={() => setTemplate(undefined)} />}
      {profileField && profile && !firstProfile && <ConnectionProfiles id={id} state={state} label={profileField.group} profile={profile} notify={notify}
        creating={creating} onAdd={() => { state.setError(""); setCreating(true); }}/>}
      {(creating || firstProfile) && profile ? <NewProfile module={module} profile={profile} state={state} onClose={saved => {
        setCreating(false);
        state.setError("");
        if (saved) notify("Profile created");
      }}/> : <>
      {groups.map(group => (
        <Fragment key={group}>
          <section className="plugin-section">
            <h2 className="preferences-section-label">{group}</h2>
            <div className="preference-card">
              {settings.filter(field => field.group === group).map(field => {
                const key = profileId + ":" + field.key;
                const save = (value: string) => void saveField(field, value);
                return field.control.kind === "endpoint" && profile?.endpoint_suffix
                  ? <BaseUrl key={key} field={field} suffix={profile.endpoint_suffix} disabled={busy} save={save}/>
                  : <Setting key={key} field={field} disabled={busy} save={save}/>;
              })}
            </div>
          </section>
          {group === keyGroup && <PluginAccess module={module} notify={notify}/>}
        </Fragment>
      ))}
      {keyGroup === undefined && <PluginAccess module={module} notify={notify}/>}
      </>}
      {id === AI_CHAT_ID && <AgentSettings enabled={module.enabled} />}
      {module.settings_action && <section className="plugin-section">
        <h2 className="preferences-section-label">Plugin Action</h2>
        <div className="preference-card">
          <div className="plugin-row">
            <span>{module.enabled ? module.settings_action.description : "Enable this plugin to open its action."}</span>
            <Button disabled={busy || !module.enabled} onClick={() => void openSettingsAction(state, module)}>
              {module.settings_action.label} <ArrowUpRight size={14} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </section>}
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
