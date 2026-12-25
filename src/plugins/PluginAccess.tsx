import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { Eye, EyeOff, FolderOpen, FolderInput, Unplug } from "lucide-react";
import { commands, type ModuleInfo } from "../bindings";
import { displayPath } from "../displayPath";
import { errorMessage } from "../preferences-client";
import { Alert, Button, Input } from "../ui/controls";

const permissionsInfo: Record<string, [string, string]> = {
  network: ["Network", "Connect to the configured endpoint or approved domains"],
  "calendar:read": ["Calendar", "Read attached iCalendar files"],
  "notes:folder": ["Notes folder", "Create subfolders and read, edit, move and trash Markdown files in a folder you choose"],
  reminders: ["Reminders", "Show scheduled desktop reminders while Beam is running"],
  storage: ["Local storage", "Save data locally"],
  "files:pick": ["File picker", "Pick files"],
  "files:open": ["Open files", "Open files and show thumbnails"],
  "search:live": ["Live search", "Read text typed in launcher search when allowed"],
  clipboard: ["Clipboard", "Copy text to the clipboard"],
  open_url: ["Open URLs", "Open URLs"],
};

export function permissionName(permission: string) {
  return permissionsInfo[permission]?.[0] ?? permission;
}

function permissionLabel(permission: string) {
  return permissionsInfo[permission]?.[1] ?? permission;
}

export function Permissions({ permissions, update }: { permissions: string[]; update?: string[] }) {
  const added = update?.filter(permission => !permissions.includes(permission)) ?? [];
  if (!permissions.length && !added.length) return null;
  return <section className="plugin-section">
    <h2 className="preferences-section-label">Permissions</h2>
    <ul className="plugin-permissions">
      {permissions.map(permission => <li key={permission}>{permissionLabel(permission)}</li>)}
      {added.map(permission => <li key={permission}><strong>New in update</strong> · {permissionLabel(permission)}</li>)}
    </ul>
  </section>;
}

export function PluginAccess({ module, notify }: { module: ModuleInfo; notify: (message: string) => void }) {
  const profile = module.fields.find(field => field.control.kind === "profiles")?.control;
  const profileId = profile?.kind === "profiles" ? profile.id : "";
  const keyLabel = profile?.kind === "profiles" ? profile.api_key_label : "";
  return <>
    {!!module.network_domains.length && <section className="plugin-section">
      <h2 className="preferences-section-label">{profileId ? <>{keyLabel} <span className="key-optional">Optional</span></> : "Network access"}</h2>
      {(!module.enabled || !profileId) && <p className="plugin-section-hint">{module.enabled
        ? "Allow each domain separately. Updating the plugin requires a new approval."
        : "Enable the plugin to manage connections."}</p>}
      {module.enabled && <div className="preference-card">
        {module.network_domains.map(domain =>
          <NetworkGrant key={module.id + ":" + module.plugin_revision + ":" + profileId + ":" + domain} module={module} domain={domain}
            profileId={profileId} keyLabel={keyLabel} notify={notify}/>)}
      </div>}
    </section>}
    {module.permissions.includes("notes:folder") && <NotesFolder key={module.id} id={module.id} />}
  </>;
}

export function ApiKeyInput({ label, value, onChange, disabled, connected }: {
  label: string; value: string; onChange: (value: string) => void; disabled: boolean; connected?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  useEffect(() => { if (!value) setRevealed(false); }, [value]);
  return <div className="profile-key">
    <Input autoFocus={connected} type={revealed ? "text" : "password"} autoComplete="off" autoCapitalize="off" spellCheck={false}
      aria-label={label} disabled={disabled} maxLength={2048} placeholder={connected ? "Enter replacement key" : "Enter API key"}
      value={value} onChange={event => onChange(event.target.value)} />
    <button type="button" className="icon-button" aria-label={revealed ? "Hide API key" : "Show API key"}
      disabled={disabled || !value} onClick={() => setRevealed(!revealed)}>
      {revealed ? <EyeOff size={14}/> : <Eye size={14}/>}
    </button>
  </div>;
}

function NetworkGrant({ module, domain, profileId, keyLabel, notify }: {
  module: ModuleInfo; domain: string; profileId: string; keyLabel: string; notify: (message: string) => void;
}) {
  const [connected, setConnected] = useState<boolean>();
  const [token, setToken] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const oauth = module.oauth?.domain === domain ? module.oauth : null;

  async function change(operation: "status" | "save" | "remove" | "oauth") {
    setBusy(true);
    setError("");
    try {
      setConnected(await commands.pluginNetworkGrant(module.id, module.plugin_revision, domain, profileId,
        operation, operation === "save" ? token.trim() : ""));
      setToken("");
      setEditing(false);
      if (profileId && operation === "save") notify("API key saved");
      if (profileId && operation === "remove") notify("API key removed");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void change("status"); }, []);

  if (profileId) return <div className="network-grant">
    {connected && !editing ? <div className="plugin-row">
      <Input className="saved-key" readOnly aria-label={keyLabel + " saved"} value="********************" />
      <div className="grant-actions">
        <Button type="button" disabled={busy} onClick={() => { setError(""); setEditing(true); }}>Replace</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => void change("remove")}>Remove</Button>
      </div>
    </div> : connected === undefined ? <div className="plugin-row">
      <span>{busy ? "Checking for a saved key…" : "Key status unavailable"}</span>
      {!busy && <Button variant="ghost" onClick={() => void change("status")}>Retry</Button>}
    </div> : <form className="plugin-row" onSubmit={event => {
      event.preventDefault();
      if (!busy && token.trim()) void change("save");
    }}>
      <ApiKeyInput label={keyLabel} value={token} onChange={setToken} disabled={busy} connected={connected}/>
      <div className="grant-actions">
        {connected && <Button type="button" variant="ghost" disabled={busy}
          onClick={() => { setToken(""); setEditing(false); setError(""); }}>Cancel</Button>}
        <Button type="submit" disabled={busy || !token.trim()}>Save</Button>
      </div>
    </form>}
    {error && <Alert>{error}</Alert>}
  </div>;

  return <div className="network-grant">
    <div className="plugin-row">
      <span>{domain}<small>{connected === undefined ? busy ? "Checking access…" : "Status unavailable"
        : connected ? "Allowed for this version" : "Not connected"}</small></span>
      <div className="grant-actions">
        {connected === undefined ? <Button disabled={busy} onClick={() => void change("status")}>Retry</Button>
          : connected ? <Button disabled={busy} onClick={() => void change("remove")}>Disconnect</Button>
          : !editing && <>
            <Button variant="ghost" disabled={busy} onClick={() => setEditing(true)}>Use token</Button>
            <Button disabled={busy} aria-label={"Allow " + domain} onClick={() => void change("save")}>Allow</Button>
          </>}
      </div>
    </div>
    {editing && <form className="grant-actions grant-token" onSubmit={event => {
      event.preventDefault();
      if (!busy && token.trim()) void change("save");
    }}>
      <Input type="password" autoFocus autoComplete="off" disabled={busy} aria-label={"Bearer token for " + domain}
        placeholder="Bearer token" maxLength={2048} value={token} onChange={e => setToken(e.target.value)} />
      <Button type="button" variant="ghost" disabled={busy} onClick={() => {
        setToken(""); setEditing(false); setError("");
      }}>Cancel</Button>
      <Button type="submit" disabled={busy || !token.trim()}>Save and allow</Button>
      <small>Saved in your system credential store for this destination. Disconnect to remove it.</small>
    </form>}
    {oauth && connected === false && !editing && <div className="plugin-row">
      <span>Sign in via {new URL(oauth.authorizeUrl).hostname}
        <small>Exchange at {new URL(oauth.tokenUrl).hostname} · {oauth.scopes.join(", ")}</small>
      </span>
      <Button disabled={busy} onClick={() => void change("oauth")}>Sign in</Button>
    </div>}
    {error && <Alert>{error}</Alert>}
  </div>;
}

function NotesFolder({ id }: { id: string }) {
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
    <p className="plugin-section-hint">This plugin can read and edit Markdown in this folder and its subfolders.
      {path && " Disconnecting leaves your files in place."}</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
