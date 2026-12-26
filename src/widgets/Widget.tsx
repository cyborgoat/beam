import { t } from "../i18n.ts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ArrowUpRight, Check, Link2, Minimize2, Pin, Plus, RotateCw, Unlink } from "lucide-react";
import type { WidgetView, WidgetLink, WidgetRow } from "@beam/plugin-sdk";
import { commands, type WidgetInput_Serialize as Input } from "../bindings";
import { mac } from "../shortcuts";
import { runWidget } from "./worker";
import "./widget.css";

async function nextPage(input: Input, view: WidgetView, signal: AbortSignal) {
  const rows = view.rows ?? [];
  const next = await runWidget(input, signal, rows.length);
  const ids = new Set(rows.map(row => row.id));
  if (!next.rows || next.rows.some(row => ids.has(row.id))) throw Error(t("Invalid widget page"));
  return { ...view, rows: [...rows, ...next.rows], hasMore: next.hasMore };
}

type Card = { input: Input; view?: WidgetView; generation: number };
type WidgetMenuAction = "small" | "medium" | "hide" | "settings";
type WidgetAction = WidgetMenuAction | "pin" | "unpin" | "connect" | "detach" | "collapse" | "expand";

export default function Widget() {
  const [card, setCard] = useState<Card>();
  const [error, setError] = useState("");
  const [pending, confirm] = useState<WidgetRow>();
  const paging = useRef<AbortController | null>(null);
  const content = useRef<HTMLElement>(null);
  const [saving, setSaving] = useState("");
  const completion = useRef<AbortController | null>(null);
  const [changing, setChanging] = useState(false);
  const dragging = useRef(false);
  const collapsedPress = useRef<{ x: number; y: number; independent: boolean } | null>(null);
  const [grouped, setGrouped] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [noTarget, setNoTarget] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [revision, refresh] = useState(0);
  const reload = () => refresh(n => n + 1);
  const menuSelection = useEffectEvent((action: WidgetMenuAction) => void change(action));

  useEffect(() => {
    // A sleeping or occluded webview can miss a calendar boundary or display change.
    // Check the clock locally. No worker or native call runs on an ordinary tick.
    const display = () => [screen.availWidth, screen.availHeight, devicePixelRatio].join("/");
    let previous = display();
    let last = Date.now();
    let offset = new Date().getTimezoneOffset();
    const clock = window.setInterval(() => {
      const now = Date.now();
      const zone = new Date().getTimezoneOffset();
      const screenId = display();
      const resumed = Math.abs(now - last - 60000) > 15000;
      if (!dragging.current && (screenId !== previous || resumed)) {
        void commands.widgetRestore().catch(() => setError(t("Couldn’t restore position")));
      }
      if (resumed || zone !== offset) reload();
      last = now;
      offset = zone;
      previous = screenId;
    }, 60000);
    // Global Tauri listeners also receive events addressed to other widgets.
    const widget = getCurrentWebviewWindow();
    const subscriptions = [
      widget.listen("beam://widget-refresh", reload),
      widget.listen<boolean>("beam://widget-snap", event => setSnapping(event.payload)),
      widget.listen<boolean>("beam://widget-grouped", event => setGrouped(event.payload)),
      widget.listen<boolean>("beam://widget-pinned", event => setPinned(event.payload)),
      widget.listen<WidgetMenuAction>("beam://widget-menu", event => menuSelection(event.payload)),
    ];
    void Promise.all(subscriptions).then(reload, () => setError(t("Couldn’t watch widget changes")));
    return () => {
      window.clearInterval(clock);
      for (const stop of subscriptions) void stop.then(off => off(), () => {});
    };
  }, []);

  useEffect(() => {
    if (!noTarget) return;
    const timer = window.setTimeout(() => setNoTarget(false), 2500);
    return () => window.clearTimeout(timer);
  }, [noTarget]);

  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    confirm(undefined);
    async function update() {
      const input = await commands.widgetInput();
      if (signal.aborted) return;
      setGrouped(input.grouped);
      setPinned(input.pinned);
      let view: WidgetView;
      try {
        view = await runWidget(input, signal);
        const scroll = content.current?.scrollTop ?? 0;
        const needed = Math.ceil(scroll / (input.small ? 31 : 34)) + 6;
        while (view.hasMore && (view.rows?.length ?? 0) < needed && !signal.aborted)
          view = await nextPage(input, view, signal);
      } catch {
        if (signal.aborted) return;
        setCard({ input, generation: revision });
        setError(t("Couldn’t load widget"));
        return;
      }
      if (signal.aborted) return;
      setCard({ input, view, generation: revision });
      setError(message => message === "Couldn’t load widget" ? "" : message);
      if (view.refreshAt) timer = window.setTimeout(reload, Math.min(86400000, Math.max(60000, view.refreshAt - Date.now())));
    }
    void update().catch(() => {
      if (!signal.aborted) { setCard(undefined); setError(t("Couldn’t load widget")); }
    });
    return () => {
      controller.abort();
      completion.current?.abort();
      paging.current?.abort();
      window.clearTimeout(timer);
    };
  }, [revision]);

  async function loadMore() {
    const pane = content.current;
    if (!pane || pane.scrollHeight - pane.scrollTop - pane.clientHeight > 100 ||
        !card?.view?.hasMore || paging.current || card.generation !== revision) return;
    const controller = paging.current = new AbortController();
    try {
      const view = await nextPage(card.input, card.view, controller.signal);
      if (!controller.signal.aborted) setCard({ ...card, view });
    } catch {
      if (!controller.signal.aborted) setError(t("Couldn’t load more items"));
    } finally {
      if (paging.current === controller) paging.current = null;
    }
  }
  useEffect(() => { void loadMore(); }, [card]);

  async function open(link: WidgetLink) {
    if (!card || completion.current) return;
    setError("");
    try { await commands.widgetOpen(card.input.revision, link.commandId, link.argument ?? null); }
    catch { setError(t("Couldn’t open command")); }
  }

  async function complete(row: WidgetRow, confirmed = false) {
    if (!card || completion.current) return;
    if (row.complete?.confirm && !confirmed) return confirm(row);
    const { input } = card;
    const controller = new AbortController();
    completion.current = controller;
    setSaving(row.id);
    setError("");
    confirm(undefined);
    try {
      const after = await runWidget(input, controller.signal, row.id);
      if (controller.signal.aborted) return;
      await commands.widgetCommit(input.revision, input.record, after);
    } catch {
      if (controller.signal.aborted) return;
      setError(t("Couldn’t save. Try again."));
      reload();
    } finally {
      completion.current = null;
      setSaving("");
    }
  }

  const { input, view } = card ?? {};
  const title = input?.spec.title ?? t("Widget");
  const pinLabel = pinned ? t("Unpin from top") : t("Always on top");
  const groupLabel = grouped ? t("Detach widget") : t("Connect to nearest widget");
  async function change(action: WidgetAction) {
    if (completion.current || changing) return;
    setChanging(true);
    setNoTarget(false);
    try {
      if (action === "settings") await commands.openPreferences("widgets");
      else if (action === "collapse" || action === "expand") await commands.widgetCollapse(action === "collapse");
      else if (action === "connect" || action === "detach") {
        const connected = await commands.widgetSetGrouped(action === "connect");
        setGrouped(connected);
        setNoTarget(action === "connect" && !connected);
      } else if (input) {
        if ((action === "small" && input.small) || (action === "medium" && !input.small)) return;
        await commands.configureWidget(input.plugin, input.spec.id, input.revision, action);
      }
    } catch { setError(t("Couldn’t update widget")); }
    finally { setChanging(false); }
  }

  async function drag(x: number, y: number, independent: boolean) {
    if (dragging.current) return;
    dragging.current = true;
    try { await commands.widgetDrag(x, y, independent); }
    catch { setError(t("Couldn’t move widget")); }
    finally {
      dragging.current = false;
      setSnapping(false);
    }
  }

  // Keep the header draggable while the previous card's actions are stale.
  const refreshing = !!card && card.generation !== revision;
  return <main className="desktop-widget" data-snapping={snapping || undefined} aria-busy={refreshing}
    data-small={input?.small || undefined} onContextMenu={event => {
      event.preventDefault();
      if (changing || saving || dragging.current) return;
      void commands.widgetMenu().catch(() => setError(t("Couldn’t open widget menu")));
    }}
    onMouseDown={event => { if (event.button === 0 && !(mac && event.ctrlKey)) event.preventDefault(); }}>
    <button className="widget-expand" title={t("Expand {0} · Drag to move", title)} aria-label={t("Expand {0}", title)}
      disabled={changing} onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || (mac && event.ctrlKey)) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        collapsedPress.current = { x: event.clientX, y: event.clientY, independent: event.altKey };
      }} onPointerMove={event => {
        const press = collapsedPress.current;
        if (!press || !(event.buttons & 1) || Math.hypot(event.clientX - press.x, event.clientY - press.y) < 4) return;
        collapsedPress.current = null;
        void drag(press.x, press.y, press.independent);
      }} onPointerCancel={() => { collapsedPress.current = null; }}
      onClick={event => {
        if (collapsedPress.current || event.detail === 0) void change("expand");
        collapsedPress.current = null;
      }}>
      {title.match(/[\p{L}\p{N}]/u)?.[0].toLocaleUpperCase() ?? "W"}
    </button>
    <header onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || (mac && event.ctrlKey) || (event.target as Element).closest("button")) return;
      event.preventDefault();
      void drag(event.clientX, event.clientY, event.altKey);
    }}>
      <strong>{title}</strong>
      <span>{view?.summary}</span>
      {input && <>
        <button className="widget-group-toggle" aria-label={groupLabel} aria-pressed={grouped}
          title={grouped ? `${groupLabel} · ${mac ? "Option" : "Alt"}-drag the header to move independently` : groupLabel}
          disabled={changing || !!saving} onClick={() => void change(grouped ? "detach" : "connect")}>
          {grouped ? <Link2 size={16}/> : <Unlink size={14}/>}
        </button>
        <button aria-label={pinLabel} title={pinLabel} aria-pressed={pinned} disabled={refreshing || changing || !!saving}
          onClick={() => void change(pinned ? "unpin" : "pin")}><Pin size={14}/></button>
        <button aria-label={t("Collapse widget")} title={t("Collapse widget")} disabled={changing || !!saving}
          onClick={() => void change("collapse")}><Minimize2 size={14}/></button>
      </>}
    </header>
    {noTarget && !grouped && <div className="widget-notice" role="status">{t("No available widget to connect to")}</div>}
    {pending && <section className="widget-confirm" inert={refreshing}>
      <span>{pending.complete?.confirm}</span>
      <div><button onClick={() => confirm(undefined)}>{t("Cancel")}</button>
        <button onClick={() => void complete(pending, true)}>{pending.complete?.label}</button></div>
    </section>}
    {!pending && view?.progress !== undefined && <progress aria-label={t("Progress")} value={view.progress} max={1}/>}
    <section ref={content} className="widget-content" inert={refreshing} hidden={!!pending} onScroll={() => void loadMore()}>
      {view?.text && <p>{view.text}</p>}
      {view?.rows?.map(row =>
        <div key={row.id} className="widget-item" data-saving={saving === row.id || undefined}>
          {row.complete && <button className="widget-check" title={row.complete.label}
            aria-label={row.complete.label + " " + row.title} disabled={!!saving}
            onClick={() => void complete(row)}><Check size={12}/></button>}
          {row.open ? <button title={row.title} className="widget-title" onClick={() => void open(row.open!)}>{row.title}</button>
            : <span className="widget-title">{row.title}</span>}
          {row.detail && <small data-urgent={row.urgent || undefined}>{row.detail}</small>}
        </div>)}
    </section>
    {!pending && <footer inert={refreshing}>
        {error ? <button role="alert" onClick={() => { setError(""); reload(); }}><RotateCw size={13}/>{error}</button> : <>
          {view?.primary && <button onClick={() => void open(view.primary!)}><Plus size={14}/>{view.primary.label}</button>}
          {view?.secondary && <button onClick={() => void open(view.secondary!)}>{view.secondary.label}<ArrowUpRight size={13}/></button>}
        </>}
    </footer>}
  </main>;
}
