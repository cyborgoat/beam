import { useEffect, useRef, useState } from "react";
import type { ActionItem, PluginEvent, PluginView } from "@beam/plugin-sdk";
import type { ModuleInfo } from "../bindings";
import { Alert, Button, ConfirmDialog, Input } from "../ui/controls";
import { PluginSession } from "./runtime";
import { FormBody } from "./views/FormView";
import { ListBody } from "./views/ListView";
import "./views.css";

export function SettingsView({ module, notify }: { module: ModuleInfo; notify: (message: string) => void }) {
  const { id, settings_view: command, plugin_revision: revision } = module;
  const session = useRef<PluginSession | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const toast = useRef(notify);
  toast.current = notify;
  const [view, render] = useState<PluginView>();
  const [ack, acknowledge] = useState(0);
  const [error, fail] = useState("");
  const [search, setSearch] = useState<{ value: string; event: number }>();
  const [selection, select] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pending, confirm] = useState<{ action: ActionItem; itemId?: string }>();

  useEffect(() => {
    if (!command) return;
    const worker = new PluginSession(id, command, null, {
      onRender(next, event) {
        render(next);
        if (event) acknowledge(event);
      },
      onLoading() { render(undefined); },
      onLoaded() {},
      onPop() { worker.dispatch({ type: "pop" }); },
      onToast(message) { toast.current(message); },
      onError(message) { fail(message); },
    }, undefined, undefined, true);
    session.current = worker;
    return () => { session.current = null; worker.terminate(); };
  }, [id, command, revision]);
  useEffect(() => { void session.current?.refresh(); }, [module]);

  function send(event: PluginEvent) {
    fail("");
    return session.current?.dispatch(event);
  }
  function run(action: ActionItem, itemId?: string, confirmed?: true) {
    if (action.confirmation && !confirmed) return confirm({ action, itemId });
    send({ type: "action", actionId: action.id, payload: action.payload, itemId, confirmed });
  }
  const items = view?.kind === "list" ? view.sections.flatMap(s => s.items) : [];
  const index = Math.max(0, items.findIndex(i => i.id === selection));
  const selected = items[index];
  const actions = (list?: ActionItem[], itemId?: string) => list?.map(a =>
    <Button key={a.id} variant="ghost" onClick={() => run(a, itemId)}>{a.label}</Button>);
  const submit = () => {
    if (view?.kind === "form") send({ type: "form_submit", actionId: view.submitActionId });
  };
  return <section className="plugin-section embedded-plugin">
    {error && <Alert>{error}</Alert>}
    {view && (view.kind !== "list" || view.title !== view.sections[0]?.title) && <h2 className="preferences-section-label">{view.title}</h2>}
    {view?.kind === "form" ? <div className="preference-card">
      <FormBody view={view} acknowledgedEvent={ack} firstInputRef={first}
        urlDrafts={drafts} onUrlDraftChange={(key, value) => setDrafts(d => ({ ...d, [key]: value }))}
        onFieldChange={(fieldId, value) => send({ type: "form_change", fieldId, value })}
        onAction={run} onSubmit={submit}
        copyTemporary={() => Promise.reject(new Error("Temporary copies require a sensitive launcher view."))}/>
      <div className="embedded-actions">{actions(view.actions)}<Button onClick={submit}>{view.submitLabel}</Button></div>
    </div> : view?.kind === "list" ? <div className="preference-card">
      <div className="embedded-actions">
        {view.searchPlaceholder && <Input aria-label={view.searchPlaceholder} placeholder={view.searchPlaceholder}
          value={search && search.event > ack ? search.value : view.searchValue ?? ""}
          onChange={e => {
            const value = e.target.value;
            const event = send({ type: "search_change", value });
            if (event) setSearch({ value, event });
          }}
          onKeyDown={e => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              select(items[index + (e.key === "ArrowDown" ? 1 : -1)]?.id ?? selected?.id ?? "");
            } else if (e.key === "Enter" && selected?.actions?.[0]) {
              e.preventDefault();
              run(selected.actions[0], selected.id);
            }
          }}/>}
        {actions(view.headerActions)}
      </div>
      <ListBody view={view} selectedIndex={index} onSelect={select} onAction={run}/>
      <div className="embedded-actions">
        {actions(selected?.actions, selected?.id)}
        {actions(view.actions?.filter(a => !view.headerActions?.some(h => h.id === a.id)))}
      </div>
    </div> : view && <Alert>Settings support list and form views.</Alert>}
    {pending?.action.confirmation && <ConfirmDialog {...pending.action.confirmation}
      onCancel={() => confirm(undefined)}
      onConfirm={() => { run(pending.action, pending.itemId, true); confirm(undefined); }}/>}
  </section>;
}
