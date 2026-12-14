import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { FolderPlus, Plus, RotateCcw, RotateCw, Trash2, TriangleAlert } from "lucide-react";
import { commands, type ExtensionChange, type ExtensionSettings, type Field, type ModuleInfo, type Quicklink } from "./bindings";
import { errorMessage } from "./preferences-client";
import { ExtensionIcon } from "./ExtensionIcon";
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
      return "Storage";
    case "files:pick":
      return "Pick files";
    case "files:open":
      return "Open files";
    case "clipboard":
      return "Clipboard";
    case "open_url":
      return "Open URLs";
    default:
      return permission;
  }
}

export function useExtensions() {
  const [settings, setSettings] = useState<ExtensionSettings>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const queue = useRef(Promise.resolve());

  const enqueue = useCallback((action: () => Promise<ExtensionSettings>, reportSuccess = true) => {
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
    const refresh = () => void enqueue(() => commands.extensionSettings(), false);
    refresh();
    const stop = listen("beam://extensions-changed", refresh).catch((reason) => {
      setError(errorMessage(reason));
    });
    return () => { void stop.then((unlisten) => unlisten?.()); };
  }, [enqueue]);

  function update(change: ExtensionChange) {
    return enqueue(() => commands.updateExtensions(change));
  }
  function setCommandAlias(id: string, alias: string) {
    return update({ kind: "command", id, options: { alias, enabled: true } });
  }

  async function runPluginAction(action: () => Promise<ExtensionSettings>) {
    setBusy(true);
    try {
      return await enqueue(action);
    } finally {
      setBusy(false);
    }
  }

  function installFromFolder() {
    return runPluginAction(() => commands.installPluginFromFolder());
  }

  function reloadPlugins() {
    return runPluginAction(() => commands.reloadPlugins());
  }

  function uninstallPlugin(pluginId: string, purgeData: boolean) {
    return runPluginAction(() => commands.uninstallPlugin(pluginId, purgeData));
  }

  return {
    settings,
    error,
    busy,
    update,
    setError,
    setCommandAlias,
    installFromFolder,
    reloadPlugins,
    uninstallPlugin,
  };
}

type State = ReturnType<typeof useExtensions>;

function Editable({ label, value, save, range, placeholder, disabled }: {
  label: string; value: string; save: (value: string) => void;
  range?: { min: number; max: number }; placeholder?: string; disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  return <Input className="extension-input" aria-label={label} type={range ? "number" : "text"}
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
    <div className="extension-row">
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

function Preview({ fields }: { fields: Field[] }) {
  const [expression, setExpression] = useState("12345 / 7");
  const [answer, setAnswer] = useState("");
  useEffect(() => {
    let active = true;
    commands.previewCalculation(expression).then((result) => {
      if (active) setAnswer(result);
    }).catch((reason) => { if (active) setAnswer(errorMessage(reason)); });
    return () => { active = false; };
  }, [expression, fields]);
  return (
    <section className="extension-section">
      <h2 className="preferences-section-label">Preview</h2>
      <div className="preference-card">
        <label className="extension-row">
          <span>Expression</span>
          <Input value={expression} maxLength={256} onChange={(event) => setExpression(event.target.value)} />
        </label>
        <div className="extension-row">
          <span>Result</span>
          <output className="calculation-result">{answer}</output>
        </div>
      </div>
    </section>
  );
}

export function ExtensionsToolbar({ state, showError }: { state: State; showError: boolean }) {
  const [showIssues, setShowIssues] = useState(false);
  const pluginErrors = state.settings?.plugin_errors ?? [];
  return (
    <div className="extensions-toolbar">
      <Button
        variant="ghost"
        disabled={state.busy}
        onClick={() => void state.installFromFolder()}
      >
        <FolderPlus size={13} /> Install Plugin from Folder…
      </Button>
      <Button
        variant="ghost"
        disabled={state.busy}
        onClick={() => void state.reloadPlugins()}
      >
        <RotateCw size={13} /> Reload Plugins
      </Button>
      {pluginErrors.length > 0 && (
        <Button variant="ghost" aria-expanded={showIssues} aria-controls="plugin-load-issues"
          onClick={() => setShowIssues((open) => !open)}>
          <TriangleAlert size={13} /> Plugin Load Issues ({pluginErrors.length})
        </Button>
      )}
      {showIssues && pluginErrors.length > 0 && (
        <div id="plugin-load-issues">
          <Alert>
            <ul className="extension-load-issues">
              {pluginErrors.map(({ folder, message }, index) => (
                <li key={`${folder}-${index}`}><strong>{folder}</strong><br />{message}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {showError && state.error && <Alert>{state.error}</Alert>}
    </div>
  );
}

export function ExtensionsPanel({ module, state }: { module: ModuleInfo; state: State }) {
  const { id, fields } = module;
  const { update, error, busy } = state;
  const fixed = fields.find((field) => field.key === "precision")?.value === "Fixed";
  const groups = Array.from(new Set(fields.map((field) => field.group)));
  const isDynamic = module.source === "bundled" || module.source === "user";
  const [removeOpen, setRemoveOpen] = useState(false);
  const [purgeData, setPurgeData] = useState(false);
  const removeTrigger = useRef<HTMLButtonElement>(null);
  const removeLabel = module.overriding_bundled ? "Restore Bundled" : "Uninstall";
  return (
    <div className="extension-page">
      <header>
        <ExtensionIcon icon={module.icon} />
        <div>
          <h1>{module.name}</h1>
          <p>{module.description}</p>
          <div className="extension-page-meta">
            <Badge accent={isDynamic}>{sourceLabel(module)}</Badge>
            {module.version && <span className="extension-version">v{module.version}</span>}
          </div>
        </div>
        <Switch aria-label={"Enable " + module.name} checked={module.enabled} disabled={busy}
          onCheckedChange={(enabled) => void update({ kind: "toggle", id, enabled })} />
      </header>
      {error && !removeOpen && <Alert>{error}</Alert>}
      {isDynamic && module.permissions.length > 0 && (
        <section className="extension-permission-summary">
          <h2 className="preferences-section-label">Permissions</h2>
          <ul className="extension-permissions" role="list">
            {module.permissions.map((permission) => (
              <li key={permission}>{permissionLabel(permission)}</li>
            ))}
          </ul>
        </section>
      )}
      {id === "calculator" && <Preview fields={fields} />}
      {groups.map((group) => (
        <section key={group} className="extension-section">
          <h2 className="preferences-section-label">{group}</h2>
          <div className="preference-card">
            {fields.filter((field) => field.group === group &&
              (id !== "calculator" || fixed || !["digits", "trim"].includes(field.key))).map((field) => (
              <Setting key={field.key} field={field} disabled={busy}
                save={(value) => void update({ kind: "set", id, key: field.key, value })} />
            ))}
          </div>
        </section>
      ))}
      {module.commands.length > 0 && (
        <section className="extension-section">
          <h2 className="preferences-section-label">Commands</h2>
          <div className="preference-card">
            {module.commands.map(({ id, name, options }) => (
              <div key={id} className="extension-row">
                <span>{name}</span>
                <Editable label={name + " alias"} value={options.alias} placeholder="Add alias" disabled={busy}
                  save={(alias) => void state.setCommandAlias(id, alias)} />
              </div>
            ))}
          </div>
          <p className="extension-section-hint">Set an alias to add a launcher shortcut.</p>
        </section>
      )}
      {id === "quicklinks" && <Links state={state} />}
      <div className="extension-plugin-actions">
        <Button variant="ghost" disabled={busy} onClick={() => void update({ kind: "reset", id })}>
          <RotateCcw size={13} /> Reset Defaults
        </Button>
        {module.source === "user" && (
          <Button ref={removeTrigger} variant="destructive" disabled={busy} onClick={() => {
            state.setError("");
            setPurgeData(false);
            setRemoveOpen(true);
          }}>
            <Trash2 size={13} /> {removeLabel}
          </Button>
        )}
      </div>
      {removeOpen && (
        <ConfirmDialog title={module.overriding_bundled ? `Restore bundled ${module.name}?` : `Uninstall ${module.name}?`}
          description={module.overriding_bundled
            ? "Beam will remove the installed override and keep its saved data."
            : "Beam will remove the plugin. Its saved data can be kept for a future reinstall."}
          confirmLabel={removeLabel} busy={busy} error={error} returnFocus={removeTrigger}
          onCancel={() => setRemoveOpen(false)}
          onConfirm={() => void state.uninstallPlugin(id, !module.overriding_bundled && purgeData).then((ok) => {
            if (ok) setRemoveOpen(false);
          })}>
          {!module.overriding_bundled && (
            <div className="extension-purge-option">
              <span>Also delete saved data</span>
              <Switch aria-label="Also delete saved data" checked={purgeData} disabled={busy} onCheckedChange={setPurgeData} />
            </div>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

const blank: Quicklink = {
  id: 0, version: 0, name: "", url: "", icon: "link", prompt: "", options: { alias: "", enabled: true },
};

function Links({ state }: { state: State }) {
  const [draft, setDraft] = useState<Quicklink>();
  const [removing, setRemoving] = useState<Quicklink>();
  const removeFocus = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const links = state.settings?.links ?? [];
  const filtered = links.filter((link) => [link.name, link.url, link.options.alias]
    .some((term) => term.toLowerCase().includes(query.trim().toLowerCase())));

  function edit(link?: Quicklink) {
    setDraft(link);
    setRemoving(undefined);
    state.setError("");
  }

  async function commit(change: ExtensionChange) {
    if (busy) return;
    setBusy(true);
    if (await state.update(change)) {
      edit();
      if (change.kind === "save") setQuery("");
    }
    setBusy(false);
  }

  return (
    <section className="extension-section">
      <div className="scope-section-header">
        <h2 className="preferences-section-label">Saved Links</h2>
        {!draft && <Button onClick={() => edit(blank)}><Plus size={14} /> Add Quicklink</Button>}
      </div>
      {draft ? (
        <form className="preference-card link-editor" onSubmit={(event) => {
          event.preventDefault();
          void commit({ kind: "save", link: draft });
        }}>
          <label>Name<Input required autoFocus maxLength={100} value={draft.name} placeholder="Search GitHub"
            onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>URL<Input required spellCheck={false} value={draft.url} placeholder="https://github.com/search?q={query}"
            onChange={(event) => setDraft({ ...draft, url: event.target.value })} /></label>
          <p className="link-editor-help">Use an HTTP or HTTPS address. Add <code>{"?q={query}"}</code> for a search term.</p>
          <label>Alias<Input placeholder="gh" maxLength={32} value={draft.options.alias}
            onChange={(event) => setDraft({ ...draft, options: { ...draft.options, alias: event.target.value } })} /></label>
          {draft.url.includes("{query}") && <label>Prompt<Input placeholder="Search term" maxLength={80} value={draft.prompt}
            onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} /></label>}
          <div className="link-editor-icon">
            <span>Icon</span>
            <Select label="Icon" value={draft.icon} options={["link", "globe", "book", "code", "mail", "music", "star"]}
              onChange={(icon) => setDraft({ ...draft, icon })} />
          </div>
          <div className="link-editor-actions">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => edit()}>Cancel</Button>
            <Button type="submit" disabled={busy || state.busy || !draft.name.trim() || !draft.url.trim()}>Save Quicklink</Button>
          </div>
        </form>
      ) : links.length > 0 && <Input className="link-filter" type="search" aria-label="Search Quicklinks"
        placeholder="Search Quicklinks…" value={query} onChange={(event) => setQuery(event.target.value)} />}
      {!draft && <div className="preference-card">
        {filtered.map((link) => (
          <div key={link.id} className="quicklink-row">
            <ExtensionIcon icon={link.icon} />
            <div className="quicklink-text">
              <strong>{link.name}</strong>
              <span title={link.url}>{link.options.alias || link.url}</span>
            </div>
            <div className="quicklink-actions">
              <Button variant="ghost" disabled={busy || state.busy} onClick={() => edit(link)}>Edit</Button>
              <Button variant="ghost" disabled={busy || state.busy} onClick={() => edit({
                ...link, id: 0, version: 0, name: link.name + " copy",
                options: { alias: "", enabled: link.options.enabled },
              })}>Duplicate</Button>
              <Button variant="ghost" disabled={busy || state.busy} onClick={(event) => {
                removeFocus.current = event.currentTarget;
                state.setError("");
                setRemoving(link);
              }}>Delete</Button>
            </div>
            <Switch aria-label={"Enable " + link.name} checked={link.options.enabled} disabled={busy || state.busy}
              onCheckedChange={(enabled) => void commit({
                kind: "save", link: { ...link, options: { ...link.options, enabled } },
              })} />
          </div>
        ))}
      </div>}
      {!draft && !filtered.length && <p className="preferences-description">
        {links.length ? "No matching Quicklinks" : "Add a website or search page to launch it by name."}
      </p>}
      {removing && (
        <ConfirmDialog title={`Delete “${removing.name}”?`} description="This removes the Quicklink and its alias."
          confirmLabel="Delete Quicklink" busy={busy} error={state.error} returnFocus={removeFocus}
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => void commit({ kind: "delete", id: removing.id, version: removing.version })} />
      )}
    </section>
  );
}
