import type { Preview } from "../../packages/plugin-gallery";
import { aliasIssue } from "./aliases";
import { CommandHints } from "../CommandHints";
import { IconPicker } from "../IconPicker";
import { iconPicker, shortcuts } from "@beam/plugin-sdk";
import { formatShortcut, matchesShortcut } from "../shortcuts";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { Check, Copy, Ellipsis, Plus } from "lucide-react";
import { commands, type PluginChange, type Field, type ModuleInfo, type Quicklink } from "../bindings";
import { PluginIcon } from "../PluginIcon";
import type { State } from "./usePlugins";
import { Button, ConfirmDialog, Input, Switch } from "../ui/controls";
import { errorMessage } from "../preferences-client";
import { templates, wikipedia } from "../nativePlugins";

type Add = (link?: Quicklink) => void;
type OverviewProps = { module: ModuleInfo; state: State; add: Add };
type SettingsProps = { module: ModuleInfo; state: State; initial?: Quicklink; clear: () => void };
interface Presentation {
  previews: Preview[];
  Overview: ComponentType<OverviewProps>;
  Settings: ComponentType<SettingsProps>;
  hidden?: (field: Field, fields: Field[]) => boolean;
}

const value = (fields: Field[], key: string) => fields.find((field) => field.key === key)?.value;
export const presentations: Record<string, Presentation> = {
  calculator: {
    previews: [
      { label: "Quick calculation", url: new URL("./previews/quick.webp", import.meta.url).href, alt: "Beam displays the result of an arithmetic expression in search" },
      { label: "Expression", url: new URL("./previews/expression.webp", import.meta.url).href, alt: "Using the calc alias with parentheses to calculate a total" },
      { label: "Formatting", url: new URL("./previews/format.webp", import.meta.url).href, alt: "Calculator formatting preview with a rounded result and copy button" },
    ],
    Overview: Calculator,
    Settings: CalculatorPreview,
    hidden: (field, fields) =>
      (["digits", "trim"].includes(field.key) && value(fields, "precision") !== "Fixed") ||
      (field.key === "formatted" && value(fields, "copy") === "Expression only"),
  },
  quicklinks: {
    previews: [
      { label: "Search Wikipedia", url: new URL("./previews/wiki.webp", import.meta.url).href, alt: "A Wikipedia search for lunar eclipse using the wiki alias" },
      { label: "Create Quicklink", url: new URL("./previews/create.webp", import.meta.url).href, alt: "Setting the name, alias, icon and destination of a Quicklink" },
      { label: "Manage links", url: new URL("./previews/links.webp", import.meta.url).href, alt: "Saved Quicklinks with aliases, switches and action menus" },
    ],
    Overview: Quicklinks,
    Settings: Links,
  },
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
          <CalculationResult module={module} expression={input} />
          Press Enter to copy {target}.
        </>
      ),
    },
    ...(auto ? [{ input: prefix + " (12 + 8) / 4", description: "Use the calculation prefix" }] : []),
    ...(alias ? [{ input: alias + " 100 / 3", description: "Use your alias" }] : []),
  ];
  return <CommandHints examples={examples} />;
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
  return result ? <output>= {result} · </output> : null;
}

function CalculatorPreview({ module }: SettingsProps) {
  const [expression, setExpression] = useState("12345 / 7");
  const [feedback, setFeedback] = useState("");
  const { result, error } = useCalculation(module, expression);
  useEffect(() => setFeedback(""), [expression, module]);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 2000);
    return () => clearTimeout(timer);
  }, [feedback]);
  return (
    <div className="native-demo">
      <label>
        Formatting preview
        <Input placeholder="Enter an expression" aria-invalid={!!error} maxLength={256} value={expression} onChange={(e) => setExpression(e.target.value)} />
      </label>
      <div className="demo-answer">
        <output data-error={!!error || undefined}>
          {error || result || (expression.trim() ? "…" : "Enter an expression to preview its result.")}
        </output>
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
          {feedback === "Copied" ? <Check size={14} /> : <Copy size={14} />} {feedback || "Copy result"}
        </Button>
      </div>
    </div>
  );
}

function Destination({ url, query }: { url: string; query: string }) {
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setTarget("");
    setError("");
    commands
      .previewQuicklink(url.trim(), query)
      .then((answer) => {
        if (active) setTarget(answer);
      })
      .catch((reason) => {
        if (active) setError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [url, query]);
  return <output className="destination" data-error={!!error || undefined}>{error || target}</output>;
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
    const instruction = search && !inline
      ? "Press Enter, type a search term, then press Enter again."
      : site === wikipedia ? "Press Enter to search Wikipedia." : `Press Enter to open ${link.name}.`;
    return { input, instruction, url: link.url };
  }
}

function Quicklinks({ state, add, module }: OverviewProps) {
  const example = quicklinkExample(module, state.settings?.links ?? []);
  return (
    <>
      {example ? (
        <CommandHints examples={[{ input: example.input, description: example.instruction }]} />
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

function Templates({ state, add, exampleUrl }: { state: State; add: Add; exampleUrl?: string }) {
  const links = state.settings?.links ?? [];
  return (
    <section className="plugin-section">
      <h2 className="preferences-section-label">Starter templates</h2>
      <div className="preference-card">
        {templates.map((site) => {
          if (site.url === exampleUrl) return null;
          const saved = links.find((link) => link.url === site.url);
          const used = !!aliasIssue(state.settings, site.alias);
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
                {saved ? <Check size={14}/> : <Plus size={14}/>} {saved ? "Added" : "Add"}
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
  const issue = aliasIssue(state.settings, draft?.options.alias ?? "", draft?.id);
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

  function duplicate(link: Quicklink) {
    edit({
      ...link, id: 0, version: 0, name: link.name + " copy",
      options: { alias: "", enabled: link.options.enabled },
    });
  }

  function confirmRemoval(link: Quicklink, target: HTMLElement) {
    removeFocus.current = target.closest(".quicklink-row")?.querySelector<HTMLButtonElement>(".quicklink-actions button") ?? null;
    setMenu(undefined);
    state.setError("");
    setRemoving(link);
  }

  return (
    <section className="plugin-section" onKeyDown={(event) => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || removing) return;
      if (!draft && matchesShortcut(event, shortcuts.new)) {
        event.preventDefault();
        if (!event.repeat && !busy && !state.busy) edit(blank);
      } else if (draft && matchesShortcut(event, shortcuts.save)) {
        event.preventDefault();
        if (!event.repeat) event.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      }
    }}>
      <div className="scope-section-header">
        <h2 className="preferences-section-label">
          {draft ? (draft.id ? "Edit Quicklink" : "New Quicklink") : "Saved Links"}
        </h2>
        {!draft && (
          <Button onClick={() => edit(blank)} title={formatShortcut(shortcuts.new)}>
            <Plus size={14} /> Add Quicklink
          </Button>
        )}
      </div>
      {draft ? (
        <form
          className="preference-card link-editor"
          onSubmit={(event) => {
            event.preventDefault();
            if (!issue) void commit({ kind: "save", link: draft });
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
              aria-invalid={!!issue}
              aria-describedby={issue ? "link-alias-error" : undefined}
              value={draft.options.alias}
              onKeyDown={event => {
                if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                const saved = links.find(link => link.id === draft.id)?.options.alias ?? "";
                setDraft({ ...draft, options: { ...draft.options, alias: saved } });
              }}
              onChange={(event) =>
                setDraft({ ...draft, options: { ...draft.options, alias: event.target.value } })
              }
            />
          </label>
          {issue && <small id="link-alias-error" role="alert">{issue}</small>}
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
              type="url"
              pattern="[Hh][Tt][Tt][Pp][Ss]?://.+"
              title="Enter a full HTTP or HTTPS address."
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
              title={formatShortcut(shortcuts.save)}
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
            <div key={link.id} className="quicklink-row" onKeyDown={(event) => {
              if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || removing) return;
              const action = matchesShortcut(event, shortcuts.edit) ? () => edit(link)
                : matchesShortcut(event, shortcuts.duplicate) ? () => duplicate(link)
                : matchesShortcut(event, shortcuts.delete) ? () => confirmRemoval(link, event.currentTarget)
                : undefined;
              if (!action) return;
              event.preventDefault();
              if (!event.repeat && !busy && !state.busy) action();
            }}>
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
                    <Button variant="ghost" title={formatShortcut(shortcuts.edit)} disabled={busy || state.busy} onClick={() => edit(link)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy || state.busy}
                      title={formatShortcut(shortcuts.duplicate)}
                      onClick={() => duplicate(link)}
                    >
                      Duplicate
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy || state.busy}
                      title={formatShortcut(shortcuts.delete)}
                      onClick={(event) => confirmRemoval(link, event.currentTarget)}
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
                onCheckedChange={(enabled) => {
                  if (enabled && module.enabled && aliasIssue(state.settings, link.options.alias, link.id)) {
                    edit(link);
                    return;
                  }
                  void commit({ kind: "save", link: { ...link, options: { ...link.options, enabled } } });
                }}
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
