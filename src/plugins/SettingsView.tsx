import { t } from "../i18n.ts";
import { useEffect, useLayoutEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { ActionItem, PluginEvent, PluginView } from "@beam/plugin-sdk";
import type { ModuleInfo } from "../bindings";
import { Alert, Button, ConfirmDialog, Input } from "../ui/controls";
import { backStep, moveSelection, ownsEscape } from "./navigation";
import { primaryAction } from "./actions";
import { isEmptyBackspace } from "../shortcuts";
import { ignoreKey } from "../useLauncherFocus";
import { PluginSession } from "./runtime";
import { FormBody } from "./views/FormView";
import { ListBody } from "./views/ListView";
import { sectionItems } from "./views/calendarRows";
import "./views.css";

export function SettingsView({ module, notify, exit, backRef }: { exit: () => void; backRef: Ref<() => void>; module: ModuleInfo; notify: (message: string) => void }) {
  const { id, settings_view: command, plugin_revision: revision } = module;
  const session = useRef<PluginSession | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLElement>(null);
  const leave = useRef(exit);
  leave.current = exit;
  const toast = useRef(notify);
  toast.current = notify;
  const [view, render] = useState<PluginView>();
  const [ack, acknowledge] = useState(0);
  const [error, fail] = useState("");
  const [search, setSearch] = useState<{ value: string; event: number }>();
  const [selection, select] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [discard, setDiscard] = useState(false);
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
      onPop() { leave.current(); },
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
  const items = view?.kind === "list" ? view.sections.flatMap(sectionItems) : [];
  const index = Math.max(0, items.findIndex(i => i.id === selection));
  const selected = items[index];
  const actions = (list?: ActionItem[], itemId?: string) => list?.map(a =>
    <Button key={a.id} variant="ghost" onClick={() => run(a, itemId)}>{a.label}</Button>);
  const submit = () => {
    if (view?.kind === "form") send({ type: "form_submit", actionId: view.submitActionId });
  };
  const query = view?.kind === "list" ? search && search.event > ack ? search.value : view.searchValue ?? "" : "";
  function changeSearch(value: string) {
    const event = send({ type: "search_change", value });
    if (event) setSearch({ value, event });
  }
  function goBack(confirmed = false) {
    if (pending || (discard && !confirmed)) return;
    const step = backStep({ presentation: "settings", query, canGoBack: view?.canGoBack,
      dirty: !confirmed && view?.kind === "form" &&
        (view.dirty || !!container.current?.querySelector(".ext-form[data-edited]")) });
    if (step === "clear") { changeSearch(""); filter.current?.focus(); }
    else if (step === "confirm") setDiscard(true);
    else if (step === "pop") send({ type: "pop" });
    else if (step === "exit") exit();
  }
  useImperativeHandle(backRef, () => () => goBack());
  const previous = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!view) return;
    const screen = view.kind + "/" + (view.navigationKey ?? "");
    if (previous.current && previous.current !== screen) {
      (view.kind === "form" ? first.current : filter.current)?.focus();
    }
    previous.current = screen;
  }, [view]);
  return <section ref={container} className="plugin-section embedded-plugin" onKeyDown={event => {
    if (ignoreKey(event) || pending || discard || ownsEscape(event.target)) return;
    if (event.key === "Escape" || (event.target === filter.current && isEmptyBackspace(event, query))) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) goBack();
    }
  }}>
    {discard && <ConfirmDialog title={t("Discard changes?")} description={t("Your unsaved edits will be lost.")}
      confirmLabel={t("Discard")} onCancel={() => setDiscard(false)}
      onConfirm={() => { setDiscard(false); goBack(true); }} />}
    {error && <Alert>{error}</Alert>}
    {view?.status?.kind === "error" && <Alert>{view.status.message}</Alert>}
    {view && (view.kind !== "list" || view.title !== view.sections[0]?.title) && <h2 className="preferences-section-label">{view.title}</h2>}
    {view?.kind === "form" ? <div className="preference-card">
      <FormBody view={view} acknowledgedEvent={ack} firstInputRef={first}
        urlDrafts={drafts} onUrlDraftChange={(key, value) => setDrafts(d => ({ ...d, [key]: value }))}
        onFieldChange={(fieldId, value) => send({ type: "form_change", fieldId, value })}
        onAction={run} onSubmit={submit}
        copyTemporary={() => Promise.reject(new Error(t("Temporary copies require a sensitive launcher view.")))}/>
      <div className="embedded-actions">{actions(view.actions)}<Button onClick={submit}>{view.submitLabel}</Button></div>
    </div> : view?.kind === "list" ? <div className="preference-card">
      <div className="embedded-actions">
        {view.searchPlaceholder && <Input aria-label={view.searchPlaceholder} placeholder={view.searchPlaceholder}
          ref={filter} value={query} onChange={e => changeSearch(e.target.value)}
          onKeyDown={e => {
            if (ignoreKey(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              select(items[moveSelection(index, items.length, e.key === "ArrowDown" ? 1 : -1)]?.id ?? "");
            } else if (e.key === "Enter" && !e.repeat) {
              const primary = primaryAction(view, selected);
              if (primary) {
                e.preventDefault();
                run(primary.action, primary.itemId);
              }
            }
          }}/>}
        {actions(view.headerActions)}
      </div>
      <ListBody view={view} selectedIndex={index} onSelect={select} onAction={run}/>
      <div className="embedded-actions">
        {actions(selected?.actions, selected?.id)}
        {actions(view.actions?.filter(a => !view.headerActions?.some(h => h.id === a.id)))}
      </div>
    </div> : view && <Alert>{t("Settings support list and form views.")}</Alert>}
    {pending?.action.confirmation && <ConfirmDialog {...pending.action.confirmation}
      onCancel={() => confirm(undefined)}
      onConfirm={() => { run(pending.action, pending.itemId, true); confirm(undefined); }}/>}
  </section>;
}
