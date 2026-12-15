import { SearchExamples } from "../SearchExample";
import { IconPicker } from "../IconPicker";
import { iconPicker } from "@beam/plugin-sdk";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { Copy, Ellipsis, Plus } from "lucide-react";
import { commands, type PluginChange, type Field, type ModuleInfo, type Quicklink } from "../bindings";
import { PluginIcon } from "../PluginIcon";
import type { State } from "../PluginSettings";
import { Button, ConfirmDialog, Input, Switch } from "../ui/controls";
import { errorMessage } from "../preferences-client";
import { templates, wikipedia } from "../nativePlugins";

type Add = (link?: Quicklink) => void;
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
    Settings: CalculatorPreview,
    hidden: (field, fields) =>
      (["digits", "trim"].includes(field.key) && value(fields, "precision") !== "Fixed") ||
      (field.key === "formatted" && value(fields, "copy") === "Expression only"),
  },
  quicklinks: { Overview: Quicklinks, Settings: Links },
};

function Calculator({ module }: OverviewProps) {
  if (!module.enabled)
    return <p className="plugin-about">Enable Calculator in Settings to try it in Beam.</p>;
  const alias = module.commands[0]?.options.alias;
  const prefix = value(module.fields, "prefix") ?? "=";
  const auto = value(module.fields, "auto") === "true";
  const copy = value(module.fields, "copy");
  const target =
    copy === "Expression only"
      ? "the expression"
      : copy === "Expression and result"
        ? "the expression and result"
        : "the result";
  const input = (auto ? "" : prefix + " ") + "24 * 365";
  const examples = [
    {
      input,
      description: (
        <>
          Press <kbd>Enter</kbd> to copy {target}.
        </>
      ),
    },
    ...(auto ? [{ input: prefix + " (12 + 8) / 4", description: "Use the calculation prefix" }] : []),
    ...(alias ? [{ input: alias + " 100 / 3", description: "Use your alias" }] : []),
  ];
  return (
    <SearchExamples
      examples={examples}
      more="More ways to calculate"
      result={<CalculationResult module={module} expression={input} />}
    />
  );
}

function useCalculation(module: ModuleInfo, expression: string) {
  const [result, setResult] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setResult("");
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
  return { result, error };
}

function CalculationResult({ module, expression }: { module: ModuleInfo; expression: string }) {
  const { result } = useCalculation(module, expression);
  return result ? <output className="example-result example-value">{result}</output> : null;
}

function CalculatorPreview({ module }: SettingsProps) {
  const [expression, setExpression] = useState("12345 / 7");
  const [feedback, setFeedback] = useState("");
  const { result, error } = useCalculation(module, expression);
  useEffect(() => setFeedback(""), [expression, module]);
  return (
    <div className="native-demo">
      <label>
        Formatting preview
        <Input maxLength={256} value={expression} onChange={(e) => setExpression(e.target.value)} />
      </label>
      <div className="demo-answer">
        <output>{error || result || "…"}</output>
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
      </div>
    </div>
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

function quicklinkExample(module: ModuleInfo, links: Quicklink[]) {
  if (!module.enabled) return;
  const enabled = (key: string) => value(module.fields, key) === "true";
  const active = links.filter((link) => link.options.enabled);
  const priority = (link: Quicklink) => {
    if (link.url === wikipedia.url) return 0;
    if (templates.some((site) => site.url === link.url)) return 1;
    return link.url.includes("{query}") ? 2 : 3;
  };
  for (const link of active.sort((a, b) => priority(a) - priority(b))) {
    const alias = link.options.alias;
    const search = link.url.includes("{query}");
    const inline = search && alias && enabled("inline");
    if (search && !inline && !enabled("prompt")) continue;
    let input = alias || (enabled("names") ? link.name : "");
    if (!input && enabled("domains")) {
      try {
        input = new URL(link.url).hostname;
      } catch {
        continue;
      }
    }
    if (!input || input.length > 256) continue;
    const site = templates.find((item) => item.url === link.url);
    if (inline) input += " " + (site?.term ?? "beam");
    const instruction =
      search && !inline ? (
        <>
          Press <kbd>Enter</kbd>, type a search term, then press <kbd>Enter</kbd> again.
        </>
      ) : (
        <>
          Press <kbd>Enter</kbd> to {site === wikipedia ? "search Wikipedia" : "open " + link.name}.
        </>
      );
    let destination = link.name;
    if (enabled("url")) {
      try {
        destination = new URL(link.url).hostname;
      } catch {
        continue;
      }
    }
    return { input, instruction, url: link.url, destination };
  }
}

function Quicklinks({ state, add, module }: OverviewProps) {
  const example = quicklinkExample(module, state.settings?.links ?? []);
  return (
    <>
      <section className="plugin-section">
        {example ? (
          <SearchExamples
            examples={[{ input: example.input, description: example.instruction }]}
            result={<div className="example-result example-destination">{example.destination}</div>}
          />
        ) : (
          <p className="plugin-section-hint">
            {module.enabled
              ? "Create a Quicklink or choose a starter template to get started."
              : "Enable Quicklinks in Settings to try a shortcut in Beam."}
          </p>
        )}
        <Button className="create-link" onClick={() => add(blank)}>
          <Plus size={14} />
          Create Quicklink
        </Button>
      </section>
      <Templates state={state} add={add} exampleUrl={example?.url} />
      <p className="plugin-about">
        Set up custom URLs, search parameters, aliases and icons in{" "}
        <button className="text-button" onClick={() => add()}>
          Settings →
        </button>
      </p>
    </>
  );
}

function aliasUsed(state: State, alias: string, id = 0) {
  const key = alias.trim().toLowerCase();
  return (
    !!key &&
    (state.settings?.links.some((link) => link.id !== id && link.options.alias.toLowerCase() === key) ||
      state.settings?.modules.some((item) =>
        item.commands.some((cmd) => cmd.options.alias.toLowerCase() === key),
      ))
  );
}

function Templates({ state, add, exampleUrl }: { state: State; add: Add; exampleUrl?: string }) {
  const links = state.settings?.links ?? [];
  return (
    <section className="plugin-section">
      <h2 className="preferences-section-label">Starter templates</h2>
      <div className="preference-card">
        {templates.map((site) => {
          if (site.url === exampleUrl) return null;
          const saved = links.find((link) => link.url === site.url);
          const used = aliasUsed(state, site.alias);
          return (
            <div className="quicklink-row" key={site.url}>
              <PluginIcon icon={site.icon} />
              <div className="quicklink-text">
                <strong>{site.name}</strong>
                <span>
                  {new URL(site.url).hostname}
                  {!saved && used && " · Alias taken"}
                </span>
              </div>
              <kbd>{saved ? saved.options.alias || "—" : used ? "—" : site.alias}</kbd>
              <Button
                disabled={!!saved || state.busy}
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

function Links({ state, initial, clear, module }: SettingsProps) {
  const [term, setTerm] = useState("beam");
  const [uploadError, setUploadError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const inline = value(module.fields, "inline") === "true";
  const prompt = value(module.fields, "prompt") === "true";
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

  const alias = draft?.options.alias.trim().toLowerCase() ?? "";
  const search = draft?.url.includes("{query}");
  const issue = aliasUsed(state, alias, draft?.id)
    ? "This alias is already in use."
    : alias && !/^[a-z][a-z0-9_-]{0,31}$/.test(alias)
      ? "Start with a letter. Use letters, numbers, _ or -."
      : "";
  function edit(link?: Quicklink) {
    setUploadError("");
    setTerm("beam");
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
        <h2 className="preferences-section-label">
          {draft ? (draft.id ? "Edit Quicklink" : "New Quicklink") : "Saved Links"}
        </h2>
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
              placeholder="Team docs"
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
          <label>
            Alias
            <Input
              placeholder="Optional, e.g. docs"
              maxLength={32}
              value={draft.options.alias}
              onChange={(event) =>
                setDraft({ ...draft, options: { ...draft.options, alias: event.target.value } })
              }
            />
          </label>
          {issue && <small role="alert">{issue}</small>}
          <div className="link-editor-icon">
            <span>Icon</span>
            <IconPicker
              {...iconPicker("icon", "Icon", draft.icon)}
              custom
              onChange={(icon) => {
                setUploadError("");
                setDraft({ ...draft, icon });
              }}
            />
          </div>
          <div className="link-editor-help">
            <input
              hidden
              type="file"
              ref={file}
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const image = event.target.files?.[0];
                event.target.value = "";
                if (!image) return;
                if (image.size > 524288 || !["image/png", "image/jpeg", "image/webp"].includes(image.type)) {
                  setUploadError("Choose a PNG, JPEG or WebP up to 512 KB.");
                  return;
                }
                const reader = new FileReader();
                setBusy(true);
                reader.onloadend = () => {
                  setBusy(false);
                  if (typeof reader.result !== "string") return setUploadError("Could not read image.");
                  const icon = "upload:" + reader.result.split(",")[1];
                  setUploadError("");
                  setDraft((current) => current && { ...current, icon });
                };
                reader.readAsDataURL(image);
              }}
            />
            <Button type="button" disabled={busy} onClick={() => file.current?.click()}>
              {draft.icon.includes(":") ? "Replace…" : "Upload image…"}
            </Button>
            {draft.icon.includes(":") && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setUploadError("");
                  setDraft({ ...draft, icon: "link" });
                }}
              >
                Remove
              </Button>
            )}
            <p>Static PNG, JPEG or WebP · 512 KB · up to 2048 × 2048</p>
            {uploadError && <small role="alert">{uploadError}</small>}
          </div>
          <strong>Destination</strong>
          <label>
            URL
            <Input
              required
              spellCheck={false}
              value={draft.url}
              placeholder="https://example.com"
              onChange={(event) => setDraft({ ...draft, url: event.target.value })}
            />
          </label>
          <p className="link-editor-help">
            Use an HTTP or HTTPS address.{" "}
            {search ? (
              "Beam replaces {query} with your search term."
            ) : (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  const [base, ...hash] = draft.url.split("#");
                  const suffix = /[?&][^?&=]+=$/.test(base)
                    ? ""
                    : /[?&]$/.test(base)
                      ? "q="
                      : base.includes("?")
                        ? "&q="
                        : "?q=";
                  setDraft({ ...draft, url: [base + suffix + "{query}", ...hash].join("#") });
                }}
              >
                Add search parameter
              </button>
            )}
          </p>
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
          {draft.url && (
            <>
              <strong>Preview</strong>
              {search && (
                <label>
                  Example
                  <Input value={term} onChange={(e) => setTerm(e.target.value)} />
                </label>
              )}
              <div className="quicklink-row">
                <PluginIcon icon={draft.icon} custom />
                <div className="quicklink-text">
                  <strong>{draft.name || "New Quicklink"}</strong>
                  <span>
                    {search && !(inline && alias)
                      ? prompt
                        ? draft.prompt || "Enter query"
                        : "Enable prompting or set up an inline alias"
                      : "Open"}
                  </span>
                </div>
                {alias && (
                  <kbd>
                    {alias}
                    {search && inline ? " " + term : ""}
                  </kbd>
                )}
              </div>
              <Destination url={draft.url} query={term} />
            </>
          )}
          {state.error && <small role="alert">{state.error}</small>}
          <div className="link-editor-actions">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => edit()}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!!issue || busy || state.busy || !draft.name.trim() || !draft.url.trim()}
            >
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
              <PluginIcon icon={link.icon} custom />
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
