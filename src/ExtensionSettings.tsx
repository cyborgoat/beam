import { useEffect, useRef, useState } from "react";
import { Plus, RotateCcw } from "lucide-react";
import { commands, type ExtensionChange, type ExtensionSettings, type Field, type ModuleInfo, type Quicklink } from "./bindings";
import { errorMessage } from "./preferences-client";
import { ExtensionIcon } from "./ExtensionIcon";

export function useExtensions() {
  const [settings, setSettings] = useState<ExtensionSettings>();
  const [error, setError] = useState("");
  const queue = useRef(Promise.resolve());
  const latest = useRef<ExtensionSettings | undefined>(undefined);

  function accept(next: ExtensionSettings) {
    latest.current = next;
    setSettings(next);
  }

  useEffect(() => {
    commands.extensionSettings().then(accept).catch((reason) => setError(errorMessage(reason)));
  }, []);

  function update(change: ExtensionChange | ((settings: ExtensionSettings) => ExtensionChange)) {
    const pending = queue.current.then(async () => {
      setError("");
      try {
        if (!latest.current) return false;
        const request = typeof change === "function" ? change(latest.current) : change;
        accept(await commands.updateExtensions(request));
        return true;
      } catch (reason) {
        setError(errorMessage(reason));
        return false;
      }
    });
    queue.current = pending.then(() => {});
    return pending;
  }
  function editCommand(id: string, patch: { alias?: string; enabled?: boolean }) {
    return update((current) => {
      const command = current.modules.flatMap((module) => module.commands).find((item) => item.id === id);
      if (!command) throw new Error("Command unavailable.");
      return { kind: "command", id, options: { ...command.options, ...patch } };
    });
  }
  return { settings, error, update, setError, editCommand };
}

type State = ReturnType<typeof useExtensions>;

function Switch({ label, checked, change }: { label: string; checked: boolean; change: (checked: boolean) => void }) {
  return (
    <label className="toggle-switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked}
        onChange={(event) => change(event.target.checked)} />
      <span className="toggle-track" aria-hidden="true" />
    </label>
  );
}

function Editable({ label, value, save, range }: {
  label: string; value: string; save: (value: string) => void; range?: { min: number; max: number };
}) {
  const [draft, setDraft] = useState<string>();
  return <input className="extension-input" aria-label={label} type={range ? "number" : "text"}
    min={range?.min} max={range?.max} value={draft ?? value} placeholder="Alias"
    onChange={(event) => setDraft(event.target.value)}
    onBlur={() => {
      if (draft !== undefined && draft !== value) save(draft);
      setDraft(undefined);
    }}
    onKeyDown={(event) => {
      if (event.key === "Enter") event.currentTarget.blur();
      if (event.key === "Escape") setDraft(undefined);
    }} />;
}

function Setting({ field, save }: { field: Field; save: (value: string) => void }) {
  const { label, value, control } = field;
  return (
    <div className="extension-row">
      <span>{label}</span>
      {control.kind === "toggle" ?
        <Switch label={label} checked={value === "true"} change={(checked) => save(String(checked))} /> :
        control.kind === "select" ?
          <select aria-label={label} value={value} onChange={(event) => save(event.target.value)}>
            {control.options.map((option) => <option key={option}>{option}</option>)}
          </select> :
          <Editable label={label} value={value} save={save} range={control.kind === "number" ? control : undefined} />}
    </div>
  );
}

function Preview({ module }: { module: ModuleInfo }) {
  const [expression, setExpression] = useState("12345 / 7");
  const [answer, setAnswer] = useState("");
  useEffect(() => {
    let active = true;
    commands.previewCalculation(expression).then((result) => {
      if (active) setAnswer(result);
    }).catch((reason) => { if (active) setAnswer(errorMessage(reason)); });
    return () => { active = false; };
  }, [expression, module]);
  return (
    <div className="calculation-preview">
      <label>Preview<input aria-label="Preview expression" value={expression} maxLength={256}
        onChange={(event) => setExpression(event.target.value)} /></label>
      <output>{answer}</output>
    </div>
  );
}

export function ExtensionsPanel({ module, state }: { module: ModuleInfo; state: State }) {
  const { id, fields } = module;
  const { update, error } = state;
  const fixed = fields.find((field) => field.key === "precision")?.value === "Fixed";
  const groups = Array.from(new Set(fields.map((field) => field.group)));
  return (
    <div className="extension-page">
      <header>
        <ExtensionIcon icon={module.icon} />
        <div><h1>{module.name}</h1><p>{module.description}</p></div>
        <Switch label={"Enable " + module.name} checked={module.enabled}
          change={(enabled) => void update({ kind: "toggle", id, enabled })} />
      </header>
      {error && <p className="preferences-error" role="alert">{error}</p>}
      {id === "calculator" && <Preview module={module} />}
      {groups.map((group) => (
        <section key={group}>
          <h2 className="preferences-section-label">{group}</h2>
          <div className="preference-card">
            {fields.filter((field) => field.group === group &&
              (id !== "calculator" || fixed || !["digits", "trim"].includes(field.key))).map((field) => (
              <Setting key={field.key} field={field}
                save={(value) => void update({ kind: "set", id, key: field.key, value })} />
            ))}
          </div>
        </section>
      ))}
      {module.commands.length > 0 && (
        <section>
          <h2 className="preferences-section-label">Commands</h2>
          <div className="preference-card">
            {module.commands.map(({ id, name, options }) => (
              <div key={id} className="extension-row">
                <span>{name}</span>
                <Editable label={name + " alias"} value={options.alias}
                  save={(alias) => void state.editCommand(id, { alias })} />
                <Switch label={name} checked={options.enabled}
                  change={(enabled) => void state.editCommand(id, { enabled })} />
              </div>
            ))}
          </div>
        </section>
      )}
      {id === "quicklinks" && <Links state={state} />}
      <button className="toolbar-button extension-reset" onClick={() => void update({ kind: "reset", id })}>
        <RotateCcw size={13} /> Reset Defaults
      </button>
    </div>
  );
}

const blank: Quicklink = {
  id: 0, version: 0, name: "", url: "", icon: "link", prompt: "", options: { alias: "", enabled: true },
};

function Links({ state }: { state: State }) {
  const [draft, setDraft] = useState<Quicklink>();
  const [removing, setRemoving] = useState<number>();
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
    <section>
      <div className="scope-section-header">
        <h2 className="preferences-section-label">Saved Links</h2>
        {!draft && <button className="toolbar-button" onClick={() => edit(blank)}><Plus size={14} /> Add Quicklink</button>}
      </div>
      {draft ? (
        <form className="preference-card link-editor" onSubmit={(event) => {
          event.preventDefault();
          void commit({ kind: "save", link: draft });
        }}>
          <label>Name<input required autoFocus maxLength={100} value={draft.name} placeholder="Search GitHub"
            onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>URL<input required spellCheck={false} value={draft.url} placeholder="https://github.com/search?q={query}"
            onChange={(event) => setDraft({ ...draft, url: event.target.value })} /></label>
          <span>Use an HTTP or HTTPS address. Add <code>{"?q={query}"}</code> for a search term.</span>
          <label>Alias<input placeholder="gh" maxLength={32} value={draft.options.alias}
            onChange={(event) => setDraft({ ...draft, options: { ...draft.options, alias: event.target.value } })} /></label>
          {draft.url.includes("{query}") && <label>Prompt<input placeholder="Search term" maxLength={80} value={draft.prompt}
            onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} /></label>}
          <label>Icon<select value={draft.icon} onChange={(event) => setDraft({ ...draft, icon: event.target.value })}>
            {["link", "globe", "book", "code", "mail", "music", "star"].map((icon) =>
              <option key={icon} value={icon}>{icon[0].toUpperCase() + icon.slice(1)}</option>)}
          </select></label>
          <div>
            <button className="toolbar-button" type="button" disabled={busy} onClick={() => edit()}>Cancel</button>
            <button className="toolbar-button" disabled={busy || !draft.name.trim() || !draft.url.trim()}>Save Quicklink</button>
          </div>
        </form>
      ) : links.length > 0 && <input className="link-filter" type="search" aria-label="Search Quicklinks"
        placeholder="Search Quicklinks…" value={query} onChange={(event) => setQuery(event.target.value)} />}
      {!draft && <div className="preference-card">
        {filtered.map((link) => (
          <div key={link.id} className="quicklink-row">
            <ExtensionIcon icon={link.icon} />
            <div><strong>{link.name}</strong><span title={link.url}>{link.options.alias || link.url}</span></div>
            {removing === link.id ? (
              <>
                <button className="toolbar-button" disabled={busy} onClick={() => setRemoving(undefined)}>Cancel</button>
                <button className="toolbar-button" disabled={busy}
                  onClick={() => void commit({ kind: "delete", id: link.id, version: link.version })}>Confirm Delete</button>
              </>
            ) : (
              <>
                <button disabled={busy} onClick={() => edit(link)}>Edit</button>
                <button disabled={busy} onClick={() => edit({ ...link, id: 0, version: 0, name: link.name + " copy",
                  options: { ...link.options, alias: "" } })}>Duplicate</button>
                <button disabled={busy} onClick={() => setRemoving(link.id)}>Delete</button>
                <Switch label={link.name} checked={link.options.enabled}
                  change={(enabled) => void commit({ kind: "save", link: { ...link, options: { ...link.options, enabled } } })} />
              </>
            )}
          </div>
        ))}
      </div>}
      {!draft && !filtered.length && <p className="preferences-description">
        {links.length ? "No matching Quicklinks" : "Add a website or search page to launch it by name."}
      </p>}
    </section>
  );
}
