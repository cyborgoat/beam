import { useEffect, useRef, useState, type ComponentType } from "react";
import { Copy, Ellipsis, Plus } from "lucide-react";
import { commands, type PluginChange, type Field, type ModuleInfo, type Quicklink } from "../bindings";
import { PluginIcon } from "../PluginIcon";
import type { State } from "../PluginSettings";
import { Button, ConfirmDialog, Input, Select, Switch } from "../ui/controls";
import { errorMessage } from "../preferences-client";
import { nativePlugins, templates } from "../nativePlugins";

type Add = (link: Quicklink) => void;
type OverviewProps = { module: ModuleInfo; state: State; add: Add };
type SettingsProps = { module: ModuleInfo; state: State; initial?: Quicklink; clear: () => void };
interface Presentation {
  Overview: ComponentType<OverviewProps>;
  Settings: ComponentType<SettingsProps>;
  hidden?: (field: Field, fields: Field[]) => boolean;
}

const value = (fields: Field[], key: string) => fields.find((field) => field.key === key)?.value;
export const presentations: Record<string, Presentation> = {
  calculator: {
    Overview: Calculator,
    Settings: ({ module }) => <Calculator module={module} compact />,
    hidden: (field, fields) =>
      (["digits", "trim"].includes(field.key) && value(fields, "precision") !== "Fixed") ||
      (field.key === "formatted" && value(fields, "copy") === "Expression only"),
  },
  quicklinks: { Overview: Quicklinks, Settings: Links },
};

function Calculator({ module, compact }: { module: ModuleInfo; compact?: boolean }) {
  const [expression, setExpression] = useState(compact ? "12345 / 7" : "24 * 365");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const alias = module.commands[0]?.options.alias;
  const prefix = value(module.fields, "prefix") ?? "=";
  const examples = nativePlugins[0].examples
    .map(({ input, description }) => ({
      input: input.replace(/^=/, () => prefix).replace(/^calc/, () => alias || prefix),
      description,
    }))
    .filter((_, i) => (i === 0 ? value(module.fields, "auto") === "true" : i !== 2 || alias));
  useEffect(() => {
    let active = true;
    setResult("");
    setFeedback("");
    setError("");
    if (expression.trim())
      commands
        .previewCalculation(expression)
        .then((answer) => {
          if (active) setResult(answer);
        })
        .catch((reason) => {
          if (active) setError(errorMessage(reason));
        });
    return () => {
      active = false;
    };
  }, [expression, module]);
  return (
    <>
      <div className={compact ? "native-demo compact" : "native-demo"}>
        <label>
          {compact ? "Formatting preview" : "Try a calculation"}
          <Input maxLength={256} value={expression} onChange={(e) => setExpression(e.target.value)} />
        </label>
        <div className="demo-answer">
          <output>{error || result || "…"}</output>
          {!compact && (
            <Button
              disabled={!result}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result);
                  setFeedback("Copied");
                } catch {
                  setFeedback("Copy failed");
                }
              }}
            >
              <Copy size={14} /> {feedback || "Copy result"}
            </Button>
          )}
        </div>
      </div>
      {!compact && (
        <>
          <p className="plugin-about">{nativePlugins[0].about}</p>
          <section className="plugin-section">
            <h2 className="preferences-section-label">Try an example</h2>
            {examples.map((item) => (
              <div key={item.input} className="plugin-example">
                <Button onClick={() => setExpression(item.input)}>{item.input}</Button>
                {item.description}
              </div>
            ))}
          </section>
        </>
      )}
    </>
  );
}

function Destination({ url, query }: { url: string; query: string }) {
  const [target, setTarget] = useState("");
  useEffect(() => {
    let active = true;
    commands
      .previewQuicklink(url.trim(), query)
      .then((answer) => {
        if (active) setTarget(answer);
      })
      .catch((reason) => {
        if (active) setTarget(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [url, query]);
  return <output className="destination">{target}</output>;
}

function Quicklinks({ state, add }: OverviewProps) {
  const [query, setQuery] = useState("beam launcher");
  const [site, setSite] = useState(templates[0]);
  return (
    <>
      <div className="native-demo">
        <label>
          {site.name}
          <div className="demo-query">
            <kbd>{site.alias}</kbd>
            <Input
              aria-label="Example search term"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </label>
        <Destination url={site.url} query={query} />
      </div>
      <p className="plugin-about">{nativePlugins[1].about}</p>
      <Templates state={state} add={add} preview={setSite} />
    </>
  );
}

function Templates({
  state,
  add,
  preview,
}: {
  state: State;
  add: Add;
  preview?: (site: (typeof templates)[number]) => void;
}) {
  const links = state.settings?.links ?? [];
  return (
    <section className="plugin-section">
      <h2 className="preferences-section-label">Starter templates</h2>
      <div className="preference-card">
        {templates.map((site) => {
          const saved = links.find((link) => link.url === site.url);
          const used =
            links.some((link) => link.options.alias === site.alias) ||
            state.settings?.modules.some((item) =>
              item.commands.some((cmd) => cmd.options.alias === site.alias),
            );
          return (
            <div className="quicklink-row" key={site.url}>
              <PluginIcon icon={site.icon} />
              <div className="quicklink-text">
                {preview ? (
                  <Button variant="ghost" onClick={() => preview(site)}>
                    {site.name}
                  </Button>
                ) : (
                  site.name
                )}
              </div>
              <kbd>{saved ? saved.options.alias || "—" : site.alias}</kbd>
              <Button
                disabled={!!saved}
                onClick={() =>
                  add({
                    ...blank,
                    name: site.name,
                    icon: site.icon,
                    url: site.url,
                    options: { enabled: true, alias: used ? "" : site.alias },
                  })
                }
              >
                {saved ? "Added" : "Add"}
              </Button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const blank: Quicklink = {
  id: 0,
  version: 0,
  name: "",
  url: "",
  icon: "link",
  prompt: "",
  options: { alias: "", enabled: true },
};

function Links({ state, initial, clear }: SettingsProps) {
  const [draft, setDraft] = useState<Quicklink | undefined>(initial);
  const [menu, setMenu] = useState<number>();
  const [removing, setRemoving] = useState<Quicklink>();
  const removeFocus = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const links = state.settings?.links ?? [];
  const filtered = links.filter((link) =>
    [link.name, link.url, link.options.alias].some((term) =>
      term.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );

  function edit(link?: Quicklink) {
    setMenu(undefined);
    clear();
    setDraft(link);
    setRemoving(undefined);
    state.setError("");
  }

  async function commit(change: PluginChange) {
    if (busy) return;
    setBusy(true);
    if (await state.update(change)) {
      edit();
      if (change.kind === "save") setQuery("");
    }
    setBusy(false);
  }

  return (
    <section className="plugin-section">
      <div className="scope-section-header">
        <h2 className="preferences-section-label">Saved Links</h2>
        {!draft && (
          <Button onClick={() => edit(blank)}>
            <Plus size={14} /> Add Quicklink
          </Button>
        )}
      </div>
      {draft ? (
        <form
          className="preference-card link-editor"
          onSubmit={(event) => {
            event.preventDefault();
            void commit({ kind: "save", link: draft });
          }}
        >
          <label>
            Name
            <Input
              required
              autoFocus
              maxLength={100}
              value={draft.name}
              placeholder="Search GitHub"
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
          <label>
            URL
            <Input
              required
              spellCheck={false}
              value={draft.url}
              placeholder="https://github.com/search?q={query}"
              onChange={(event) => setDraft({ ...draft, url: event.target.value })}
            />
          </label>
          <p className="link-editor-help">
            Use an HTTP or HTTPS address. Add <code>{"?q={query}"}</code> for a search term.
          </p>
          <label>
            Alias
            <Input
              placeholder="gh"
              maxLength={32}
              value={draft.options.alias}
              onChange={(event) =>
                setDraft({ ...draft, options: { ...draft.options, alias: event.target.value } })
              }
            />
          </label>
          {draft.url.includes("{query}") && (
            <label>
              Prompt
              <Input
                placeholder="Search term"
                maxLength={80}
                value={draft.prompt}
                onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
              />
            </label>
          )}
          {draft.url && <Destination url={draft.url} query="beam" />}
          <div className="link-editor-icon">
            <span>Icon</span>
            <Select
              label="Icon"
              value={draft.icon}
              options={["link", "globe", "book", "code", "mail", "music", "star"]}
              onChange={(icon) => setDraft({ ...draft, icon })}
            />
          </div>
          <div className="link-editor-actions">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => edit()}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || state.busy || !draft.name.trim() || !draft.url.trim()}>
              Save Quicklink
            </Button>
          </div>
        </form>
      ) : (
        links.length > 0 && (
          <Input
            className="link-filter"
            type="search"
            aria-label="Search Quicklinks"
            placeholder="Search Quicklinks…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )
      )}
      {!draft && !links.length && <Templates state={state} add={edit} />}
      {!draft && (
        <div className="preference-card">
          {filtered.map((link) => (
            <div key={link.id} className="quicklink-row">
              <PluginIcon icon={link.icon} />
              <div className="quicklink-text">
                <strong>{link.name}</strong>
                <span title={link.url}>{link.url.split("/")[2] || link.url}</span>
              </div>
              {link.options.alias && <kbd>{link.options.alias}</kbd>}
              <div
                className="quicklink-actions"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setMenu(undefined);
                    event.currentTarget.querySelector("button")?.focus();
                  }
                }}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setMenu(undefined);
                }}
              >
                <Button
                  aria-label={"Actions for " + link.name}
                  aria-expanded={menu === link.id}
                  variant="ghost"
                  onClick={() => setMenu(menu === link.id ? undefined : link.id)}
                >
                  <Ellipsis size={16} />
                </Button>
                {menu === link.id && (
                  <div className="link-menu">
                    <Button variant="ghost" disabled={busy || state.busy} onClick={() => edit(link)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy || state.busy}
                      onClick={() =>
                        edit({
                          ...link,
                          id: 0,
                          version: 0,
                          name: link.name + " copy",
                          options: { alias: "", enabled: link.options.enabled },
                        })
                      }
                    >
                      Duplicate
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy || state.busy}
                      onClick={(event) => {
                        removeFocus.current =
                          event.currentTarget.closest(".quicklink-actions")?.querySelector("button") ?? null;
                        setMenu(undefined);
                        state.setError("");
                        setRemoving(link);
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                )}
              </div>
              <Switch
                aria-label={"Enable " + link.name}
                checked={link.options.enabled}
                disabled={busy || state.busy}
                onCheckedChange={(enabled) =>
                  void commit({
                    kind: "save",
                    link: { ...link, options: { ...link.options, enabled } },
                  })
                }
              />
            </div>
          ))}
        </div>
      )}
      {!draft && !filtered.length && (
        <p className="preferences-description">
          {links.length ? "No matching Quicklinks" : "Add a website or search page to launch it by name."}
        </p>
      )}
      {removing && (
        <ConfirmDialog
          title={`Delete “${removing.name}”?`}
          description="This removes the Quicklink and its alias."
          confirmLabel="Delete Quicklink"
          busy={busy}
          error={state.error}
          returnFocus={removeFocus}
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => void commit({ kind: "delete", id: removing.id, version: removing.version })}
        />
      )}
    </section>
  );
}
