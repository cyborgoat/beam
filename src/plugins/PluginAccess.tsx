import { t } from "../i18n.ts";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { Eye, EyeOff, FolderOpen, FolderInput, Unplug } from "lucide-react";
import { commands, type ModuleInfo } from "../bindings";
import { displayPath } from "../displayPath";
import { errorMessage } from "../preferences-client";
import { Alert, Button, ConfirmDialog, Input } from "../ui/controls";

const permissionsInfo: Record<string, string[]> = {
  get network() { return [t("Network"), t("Connect to the configured endpoint or approved domains")]; },
  get "screen:capture"() { return [t("Screen Capture"), t("Capture the screen when you start a capture command")]; },
  get "calendar:read"() { return [t("Calendar"), t("Read attached iCalendar files")]; },
  get "workspace:read"() { return [t("Workspace folder"), t("Read approved files in a folder you choose")]; },
  get "workspace:write"() { return [t("Write workspace files"), t("Create folders and edit, move or trash approved files")]; },
  get reminders() { return [t("Reminders"), t("Show scheduled desktop reminders while Beam is running")]; },
  get storage() { return [t("Local storage"), t("Save data locally")]; },
  get "files:pick"() { return [t("File picker"), t("Pick files")]; },
  get "files:open"() { return [t("Open files"), t("Open files and show thumbnails")]; },
  get "search:live"() { return [t("Live search"), t("Read text typed in launcher search when allowed")]; },
  get clipboard() { return [t("Clipboard"), t("Copy text to the clipboard")]; },
  get open_url() { return [t("Open URLs"), t("Open URLs")]; },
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
    <h2 className="preferences-section-label">{t("Permissions")}</h2>
    <ul className="plugin-permissions">
      {permissions.map(permission => <li key={permission}>{permissionLabel(permission)}</li>)}
      {added.map(permission => <li key={permission}><strong>{t("New in update")}</strong> · {permissionLabel(permission)}</li>)}
    </ul>
  </section>;
}

export function NetworkAccess({ module, notify, onKeyChange }: { module: ModuleInfo; notify: (message: string) => void; onKeyChange?: () => void }) {
  const profile = module.fields.find(field => field.control.kind === "profiles")?.control;
  const profileId = profile?.kind === "profiles" ? profile.id : "";
  const keyLabel = profile?.kind === "profiles" ? profile.api_key_label : "";
  if (!module.network_domains.length) return null;
  return <section className="plugin-section">
    <h2 className="preferences-section-label">{profileId ? <>{keyLabel} <span className="key-optional">{t("Optional")}</span></> : t("Network access")}</h2>
    {(!module.enabled || !profileId) && <p className="plugin-section-hint">{module.enabled
      ? t("Allow each domain separately. Updating the plugin requires a new approval.")
      : t("Enable the plugin to manage connections.")}</p>}
    {module.enabled && <div className="preference-card">
      {module.network_domains.map(domain =>
        <NetworkGrant key={module.id + ":" + module.plugin_revision + ":" + profileId + ":" + domain} module={module} domain={domain}
          profileId={profileId} keyLabel={keyLabel} notify={notify} onKeyChange={onKeyChange}/>)}
    </div>}
  </section>;
}

export function ApiKeyInput({ label, value, onChange, disabled, connected }: {
  label: string; value: string; onChange: (value: string) => void; disabled: boolean; connected?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const [cleared, setCleared] = useState(false);
  const showSaved = connected && !value && !cleared;
  useEffect(() => { if (!value) setRevealed(false); }, [value]);
  return <div className="profile-key">
    <Input type={revealed ? "text" : "password"} autoComplete="off" autoCapitalize="off" spellCheck={false}
      aria-label={showSaved ? t("{0} saved", label) : label} disabled={disabled} maxLength={2048}
      placeholder={connected ? "" : t("Enter API key")}
      value={showSaved ? "••••••••••••••••" : value}
      onFocus={event => { if (showSaved) event.currentTarget.select(); }}
      onBlur={() => setCleared(false)}
      onChange={event => {
        // A click can move the caret inside the mask before typing or pasting.
        const next = showSaved ? event.target.value.replaceAll("•", "") : event.target.value;
        setCleared(!next);
        onChange(next);
      }} />
    <button type="button" className="icon-button" aria-label={revealed ? t("Hide API key") : t("Show API key")}
      disabled={disabled || !value} onClick={() => setRevealed(!revealed)}>
      {revealed ? <EyeOff size={14}/> : <Eye size={14}/>}
    </button>
  </div>;
}

function NetworkGrant({ module, domain, profileId, keyLabel, notify, onKeyChange }: {
  onKeyChange?: () => void;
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
      if (profileId && operation === "save") {
        onKeyChange?.();
        notify(t("API key saved"));
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void change("status"); }, []);

  if (profileId) return <div className="network-grant">
    {connected === undefined ? <div className="plugin-row">
      <span>{busy ? t("Checking for a saved key…") : t("Key status unavailable")}</span>
      {!busy && <Button variant="ghost" onClick={() => void change("status")}>{t("Retry")}</Button>}
    </div> : <form className="plugin-row" onSubmit={event => {
      event.preventDefault();
      if (!busy && token.trim()) void change("save");
    }}>
      <ApiKeyInput label={keyLabel} value={token} onChange={value => { setToken(value); setError(""); }}
        disabled={busy} connected={connected}/>
      <Button type="submit" disabled={busy || !token.trim()}>{t("Save")}</Button>
    </form>}
    {error && <Alert>{error}</Alert>}
  </div>;

  return <div className="network-grant">
    <div className="plugin-row">
      <span>{domain}<small>{connected === undefined ? busy ? t("Checking access…") : t("Status unavailable")
        : connected ? t("Allowed for this version") : t("Not connected")}</small></span>
      <div className="grant-actions">
        {connected === undefined ? <Button disabled={busy} onClick={() => void change("status")}>{t("Retry")}</Button>
          : connected ? <Button disabled={busy} onClick={() => void change("remove")}>{t("Disconnect")}</Button>
          : !editing && <>
            <Button variant="ghost" disabled={busy} onClick={() => setEditing(true)}>{t("Use token")}</Button>
            <Button disabled={busy} aria-label={t("Allow ") + domain} onClick={() => void change("save")}>{t("Allow")}</Button>
          </>}
      </div>
    </div>
    {editing && <form className="grant-actions grant-token" onSubmit={event => {
      event.preventDefault();
      if (!busy && token.trim()) void change("save");
    }}>
      <Input type="password" autoFocus autoComplete="off" disabled={busy} aria-label={t("Bearer token for ") + domain}
        placeholder={t("Bearer token")} maxLength={2048} value={token} onChange={e => setToken(e.target.value)} />
      <Button type="button" variant="ghost" disabled={busy} onClick={() => {
        setToken(""); setEditing(false); setError("");
      }}>{t("Cancel")}</Button>
      <Button type="submit" disabled={busy || !token.trim()}>{t("Save and allow")}</Button>
      <small>{t("Saved in your system credential store for this destination. Disconnect to remove it.")}</small>
    </form>}
    {oauth && connected === false && !editing && <div className="plugin-row">
      <span>{t("Sign in via")} {new URL(oauth.authorizeUrl).hostname}
        <small>{t("Exchange at")} {new URL(oauth.tokenUrl).hostname} · {oauth.scopes.join(", ")}</small>
      </span>
      <Button disabled={busy} onClick={() => void change("oauth")}>{t("Sign in")}</Button>
    </div>}
    {error && <Alert>{error}</Alert>}
  </div>;
}

type FolderSettings = { multiple: boolean; scope: string; label?: string; location: string | null; active: string | null };

export function WorkspaceAccess({ module }: { module: ModuleInfo }) {
  const { id } = module;
  const [settings, setSettings] = useState<FolderSettings>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let sequence = 0;
    async function refresh() {
      const request = ++sequence;
      try {
        const result = await commands.workspaceFolder(id, "settings");
        if (request === sequence && result) setSettings(JSON.parse(result));
      } catch (reason) {
        if (request === sequence) setError(errorMessage(reason));
      }
    }
    void refresh();
    const stop = listen<string>("beam://workspace-changed", ({ payload }) => {
      if (payload === id) void refresh();
    });
    return () => { ++sequence; void stop.then(remove => remove()); };
  }, [id]);

  async function change(action: "disconnect" | "choose") {
    setBusy(true);
    setError("");
    try {
      await commands.workspaceFolder(id, action);
      setConfirm(false);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return error ? <Alert>{error}</Alert> : null;
  const { multiple, scope, location, active } = settings;
  const path = multiple ? location : active;
  const disconnect = multiple ? t("Revoke access") : t("Disconnect");
  const choose = multiple ? (location ? t("Change…") : t("Choose location…"))
    : active ? t("Change folder") : t("Choose folder");
  return <section className="plugin-section">
    <h2 className="preferences-section-label">{settings.label || (multiple ? t("Storage location") : t("Workspace folder"))}</h2>
    <div className="preference-card workspace-folder">
      <FolderOpen size={17} aria-hidden="true" />
      <span title={path ? displayPath(path) : undefined}>{path ? displayPath(path) :
        multiple ? t("Choose a parent folder") : t("No folder connected")}</span>
      {module.enabled && <Button disabled={busy} onClick={() => void change("choose")}>
        {!path && <FolderInput size={14} />}{choose}
      </Button>}
    </div>
    {multiple && active && !location && <p className="plugin-section-hint">
      {t("Your current folder is still available. Choose its parent to include sibling folders.")} {displayPath(active)}
    </p>}
    <div className="plugin-section-hint workspace-access">
      <span title={t("Access includes subfolders and is limited to the approved file types.")}>
        {module.permissions.includes("workspace:write") ? t("Read, write, move and trash") : t("Read only")}
        {" · "}{scope === "*" ? <strong>{t("All file types (*)")}</strong> : scope}
      </span>
      {(path || active) && <Button variant="ghost" disabled={busy} onClick={() => { setError(""); setConfirm(true); }}>
        <Unplug size={13} />{disconnect}
      </Button>}
    </div>
    {confirm && <ConfirmDialog title={multiple ? t("Revoke access to all folders?") : t("Disconnect?")} confirmLabel={disconnect} busy={busy}
      description={t("Disconnecting leaves your files in place.")} initialFocus="cancel" error={error}
      onCancel={() => { setConfirm(false); setError(""); }} onConfirm={() => void change("disconnect")}/>}
    {error && !confirm && <Alert>{error}</Alert>}
  </section>;
}
