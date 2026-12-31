import { t } from "../i18n.ts";
import { useEffect, useLayoutEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { shortcuts, type ActionItem, type ListItem, type PluginEvent, type PluginView } from "@beam/plugin-sdk";
import type { ModuleInfo } from "../bindings";
import { Alert, Button, ConfirmDialog, Input, MenuItem, OverflowMenu } from "../ui/controls";
import { backStep, moveSelection, ownsEscape } from "./navigation";
import { boundAction, formShortcut, resolveActions, rowActions } from "./actions";
import { actionKeys, actionTitle, canRunActionShortcut, isEmptyBackspace, matchesShortcut } from "../shortcuts";
import { resolveIconGlyph } from "../pluginGlyphs";
import { ignoreKey } from "../useLauncherFocus";
import { PluginSession } from "./runtime";
import { FormBody } from "./views/FormView";
import { ListBody } from "./views/ListView";
import { sectionItems } from "./views/calendarRows";
import "./views.css";

export function SettingsView({ module, notify, exit, backRef }: {
  module: ModuleInfo;
  notify: (message: string) => void;
  exit: () => void;
  backRef: Ref<() => void>;
}) {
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
  const [lastEdit, setLastEdit] = useState(0);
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
    if (itemId !== undefined && searching) return;
    if (view?.kind === "form" && action.id === view.confirmLeave?.cancelActionId) return goBack();
    if (action.confirmation && !confirmed) return confirm({ action, itemId });
    if (view?.kind === "form" && action.id === view.submitActionId) {
      send({ type: "form_submit", actionId: action.id, confirmed });
      return;
    }
    send({ type: "action", actionId: action.id, payload: action.payload, itemId, confirmed });
  }
  const items = view?.kind === "list" ? view.sections.flatMap(sectionItems) : [];
  const index = Math.max(0, items.findIndex(i => i.id === selection));
  const selected = items[index];
  // Anchor the initial selection too, so an insertion above it doesn't retarget a shortcut.
  useLayoutEffect(() => {
    if (view?.kind === "list" && view.settingsRowMenu && selected && selected.id !== selection) select(selected.id);
  }, [view, selected, selection]);
  const searching = view?.kind === "list" && search && search.event > ack;
  const { activePrimaryAction: primary, availableActions, footerAction } = resolveActions(view ?? null, selected);
  const actions = (list?: ActionItem[], itemId?: string, header = false) => list?.map(a => {
    const Icon = header && a.icon && resolveIconGlyph(a.icon);
    return <Button key={a.id} variant={header ? "default" : "ghost"} title={actionTitle(a)} onClick={() => run(a, itemId)}>
      {Icon && <Icon size={14} aria-hidden="true"/>}{a.label}
    </Button>;
  });
  const rowButtons = view?.kind === "list" && !view.settingsRowMenu
    ? selected?.actions?.filter(a => a.id !== selected.trailingAction?.id) : undefined;
  const listButtons = view?.kind === "list" ? view.actions?.filter(a => !view.headerActions?.some(h => h.id === a.id)) : undefined;
  function renderRowMenu(item: ListItem) {
    const entries = rowActions(item);
    if (!entries.length) return null;
    return <span className="embedded-row-menu" onFocus={() => select(item.id)}
      onMouseDown={e => { e.stopPropagation(); select(item.id); }}
      onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
      <OverflowMenu label={t("Manage ") + item.title} disabled={searching}>
        {entries.map(action => {
          const keys = actionKeys(action);
          return <MenuItem key={action.id} className={action.style === "destructive" ? "danger" : undefined}
            onClick={() => run(action, item.id)}>
            {action.label}{keys && <kbd className="embedded-action-keys">{keys.join(" ")}</kbd>}
          </MenuItem>;
        })}
      </OverflowMenu>
    </span>;
  }
  const submit = () => {
    if (primary) run(primary.action, primary.itemId);
  };
  const query = view?.kind === "list" ? searching ? search.value : view.searchValue ?? "" : "";
  function changeSearch(value: string) {
    const event = send({ type: "search_change", value });
    if (event) setSearch({ value, event });
  }
  function goBack(confirmed = false) {
    if (pending || (discard && !confirmed)) return;
    const step = backStep({ presentation: "settings", query, canGoBack: view?.canGoBack,
      dirty: !confirmed && view?.kind === "form" &&
        (view.dirty || lastEdit > ack || !!container.current?.querySelector(".ext-form[data-edited]")) });
    if (step === "clear") { changeSearch(""); filter.current?.focus(); }
    else if (step === "confirm") setDiscard(true);
    else if (step === "pop") send({ type: "pop" });
    else if (step === "exit") exit();
  }
  function discardChanges() {
    setDiscard(false);
    goBack(true);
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
      return;
    }
    if (filter.current && matchesShortcut(event, shortcuts.search)) {
      event.preventDefault();
      if (!event.repeat) { filter.current.focus(); filter.current.select(); }
      return;
    }
    const target = event.target as HTMLElement;
    const editing = target !== filter.current && target.closest("input, textarea, select, [contenteditable]");
    const formAction = view?.kind === "form" && formShortcut(event, primary?.action, footerAction);
    if (formAction) {
      event.preventDefault();
      if (!event.repeat) run(formAction);
      return;
    }
    if (editing || !canRunActionShortcut(event, filter.current)) return;
    const entry = boundAction(event, availableActions);
    if (entry) {
      event.preventDefault();
      if (!event.repeat) run(entry.action, entry.itemId);
    }
  }}>
    {discard && view?.kind === "form" && (view.confirmLeave
      ? <ConfirmDialog title={view.title} description={t("Save your changes before closing?")}
          neutral confirmLabel={t("Save")} onCancel={() => setDiscard(false)}
          onConfirm={() => { setDiscard(false); submit(); }} onDiscard={discardChanges} />
      : <ConfirmDialog title={t("Discard changes?")} description={t("Your unsaved edits will be lost.")}
          confirmLabel={t("Discard")} onCancel={() => setDiscard(false)} onConfirm={discardChanges} />)}
    {error && <Alert>{error}</Alert>}
    {view?.status?.kind === "error" && <Alert>{view.status.message}</Alert>}
    {view?.kind === "list" && view.headerActions?.length ? <div className="scope-section-header">
      <h2 className="preferences-section-label">{view.title}</h2>
      <div className="scope-section-actions">{actions(view.headerActions, undefined, true)}</div>
    </div> : view?.title && <h2 className="preferences-section-label">{view.title}</h2>}
    {view?.kind === "form" ? <div className="preference-card">
      <FormBody view={view} enterSubmits={primary?.action.keybinding === "Enter"} acknowledgedEvent={ack} firstInputRef={first}
        urlDrafts={drafts} onUrlDraftChange={(key, value) => setDrafts(d => ({ ...d, [key]: value }))}
        onFieldChange={(fieldId, value) => {
          const event = send({ type: "form_change", fieldId, value });
          if (event !== undefined) setLastEdit(event);
          return event;
        }}
        onAction={run} onSubmit={submit}
        copyTemporary={() => Promise.reject(new Error(t("Temporary copies require a sensitive launcher view.")))}/>
      <div className="embedded-actions">{actions(view.actions?.filter(a => a.id !== view.submitActionId))}
        <Button title={primary && actionTitle(primary.action)} onClick={submit}>{view.submitLabel}</Button></div>
    </div> : view?.kind === "list" ? <div className="preference-card">
      {view.searchPlaceholder && <div className="embedded-actions">
        <Input aria-label={view.searchPlaceholder} placeholder={view.searchPlaceholder}
          ref={filter} value={query} onChange={e => changeSearch(e.target.value)}
          onKeyDown={e => {
            if (ignoreKey(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              select(items[moveSelection(index, items.length, e.key === "ArrowDown" ? 1 : -1)]?.id ?? "");
            } else if (e.key === "Enter" && primary) {
              e.preventDefault();
              if (!e.repeat) submit();
            }
          }}/>
      </div>}
      <ListBody view={view} selectedIndex={index} onSelect={select} onAction={run}
        settings={{ renderRowMenu: view.settingsRowMenu ? renderRowMenu : undefined }}/>
      {(!!rowButtons?.length || !!listButtons?.length) && <div className="embedded-actions">
        {actions(rowButtons, selected?.id)}
        {actions(listButtons)}
      </div>}
    </div> : view && <Alert>{t("Settings support list and form views.")}</Alert>}
    {pending?.action.confirmation && <ConfirmDialog {...pending.action.confirmation}
      onCancel={() => confirm(undefined)}
      onConfirm={() => { run(pending.action, pending.itemId, true); confirm(undefined); }}/>}
  </section>;
}
