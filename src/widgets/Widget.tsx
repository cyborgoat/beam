import { t, locale } from "../i18n.ts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ArrowUpDown, ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, Link2, Minimize2, Pin, Plus, RotateCw } from "lucide-react";
import { choose } from "./contract";
import type { WidgetControl, WidgetView, WidgetLink, WidgetRow } from "@beam/plugin-sdk";
import { commands, type WidgetInput_Serialize as Input } from "../bindings";
import { PluginIcon } from "../PluginIcon";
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
type WidgetMenuAction = "small" | "medium" | "remove" | "settings";
type WidgetAction = WidgetMenuAction | "pin" | "unpin" | "detach" | "collapse" | "expand";

export default function Widget() {
  const [card, setCard] = useState<Card>();
  const [error, setError] = useState<Parameters<typeof t>[0]>();
  const [month, browse] = useState<string>();
  const [sectionCollapsed, setSectionCollapsed] = useState(false);
  const [pending, confirm] = useState<WidgetRow>();
  const paging = useRef<AbortController | null>(null);
  const content = useRef<HTMLElement>(null);
  const scrollTop = useRef(0);
  const [saving, setSaving] = useState("");
  const completion = useRef<AbortController | null>(null);
  const [changing, setChanging] = useState(false);
  const dragging = useRef(false);
  const collapsedPress = useRef<{ x: number; y: number; independent: boolean } | null>(null);
  const [pinOwner, setPinOwner] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [revision, refresh] = useState(0);
  const reload = () => refresh(n => n + 1);
  // A commit can arrive via its reply, the window event and the filesystem.
  const scheduled = useRef<number | undefined>(undefined);
  function invalidate() {
    if (scheduled.current !== undefined) return;
    scheduled.current = window.setTimeout(() => {
      scheduled.current = undefined;
      reload();
    }, 60);
  }
  const menu = useRef<{ token: number; generation: number; control: WidgetControl } | null>(null);
  const sequence = useRef(0);
  function showChoices(control: WidgetControl) {
    const token = ++sequence.current;
    menu.current = { token, generation: revision, control };
    const selected = new Set(control.selected);
    const options = control.options.map(({ label, value }): [string, boolean] => [label, selected.has(value)]);
    if (control.kind === "filter") options.unshift([control.allLabel, !selected.size]);
    void commands.widgetChoices(token, options).catch(() => setError("Couldn’t open widget menu"));
  }
  const menuSelection = useEffectEvent(async (action: WidgetMenuAction | `choice/${number}/${number}`) => {
    if (!action.startsWith("choice/")) return change(action as WidgetMenuAction);
    const [, token, index] = action.split("/");
    const current = menu.current;
    if (!current || current.token !== Number(token) || current.generation !== revision ||
        card?.generation !== revision || !card.view?.controls || changing || completion.current) return;
    menu.current = null;
    const values = choose(current.control, Number(index));
    if (!values) return;
    const selections = Object.fromEntries(card.view.controls.flatMap(c =>
      c.id === current.control.id ? [[c.id, values]] :
      card.input.selections[c.id] ? [[c.id, c.selected]] : []));
    setChanging(true);
    try {
      await commands.widgetSelect(card.input.revision, selections);
      scrollTop.current = 0;
      content.current?.scrollTo(0, 0);
      reload();
    } catch { setError("Couldn’t update widget"); }
    finally { setChanging(false); }
  });

  useEffect(() => {
    // A sleeping or occluded webview can miss a calendar boundary or display change.
    // Check the clock locally. No worker or native call runs on an ordinary tick.
    const display = () => [screen.availWidth, screen.availHeight, devicePixelRatio].join("/");
    let previous = display();
    let last = Date.now();
    let offset = new Date().getTimezoneOffset();
    const restore = () => {
      if (!dragging.current) void commands.widgetRestore().catch(() => setError("Couldn’t restore position"));
    };
    const clock = window.setInterval(() => {
      const now = Date.now();
      const zone = new Date().getTimezoneOffset();
      const screenId = display();
      const resumed = Math.abs(now - last - 60000) > 15000;
      if (screenId !== previous || resumed) restore();
      if (resumed || zone !== offset) reload();
      last = now;
      offset = zone;
      previous = screenId;
    }, 60000);
    // Global Tauri listeners also receive events addressed to other widgets.
    const widget = getCurrentWebviewWindow();
    const resume = () => {
      if (document.hidden) return;
      if (navigator.platform.startsWith("Win")) restore();
      invalidate();
    };
    document.addEventListener("visibilitychange", resume);
    const subscriptions = [
      widget.listen("beam://widget-refresh", invalidate),
      widget.listen<boolean>("beam://widget-snap", event => setSnapping(event.payload)),
      widget.listen<[boolean, boolean]>("beam://widget-grouped", ({payload}) => { setGrouped(payload[0]); setPinOwner(payload[1]); }),
      widget.listen<boolean>("beam://widget-pinned", event => setPinned(event.payload)),
      widget.listen<WidgetMenuAction>("beam://widget-menu", event => menuSelection(event.payload)),
    ];
    void Promise.all(subscriptions).then(reload, () => setError("Couldn’t watch widget changes"));
    return () => {
      window.clearInterval(clock);
      window.clearTimeout(scheduled.current);
      scheduled.current = undefined;
      document.removeEventListener("visibilitychange", resume);
      completion.current?.abort();
      for (const stop of subscriptions) void stop.then(off => off(), () => {});
    };
  }, []);

  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function update() {
      const input = await commands.widgetInput();
      if (signal.aborted) return;
      setGrouped(input.grouped);
      setPinOwner(input.pin_owner);
      setPinned(input.pinned);
      let view: WidgetView;
      try {
        view = await runWidget(input, signal, 0, month);
        const needed = Math.ceil(scrollTop.current / (input.small ? 31 : 34)) + 6;
        while (view.hasMore && (view.rows?.length ?? 0) < needed && !signal.aborted)
          view = await nextPage(input, view, signal);
      } catch {
        if (signal.aborted) return;
        confirm(undefined);
        setCard({ input, generation: revision });
        setError("Couldn’t load widget");
        return;
      }
      if (signal.aborted) return;
      confirm(current => current && view.rows?.find(row => row.id === current.id &&
        row.title === current.title && row.complete?.confirm === current.complete?.confirm));
      setCard({ input, view, generation: revision });
      setError(message => message === "Couldn’t load widget" ? undefined : message);
      if (view.refreshAt) timer = window.setTimeout(reload, Math.min(86400000, Math.max(60000, view.refreshAt - Date.now())));
    }
    void update().catch(() => {
      if (!signal.aborted) { confirm(undefined); setCard(undefined); setError("Couldn’t load widget"); }
    });
    return () => {
      controller.abort();
      paging.current?.abort();
      window.clearTimeout(timer);
    };
  }, [revision, month]);

  async function loadMore() {
    const pane = content.current;
    if (!pane?.clientHeight || pane.scrollHeight - pane.scrollTop - pane.clientHeight > 100 ||
        !card?.view?.hasMore || paging.current || card.generation !== revision) return;
    if (sectionCollapsed && card.view.trailingSection && (card.view.rows?.length ?? 0) >= card.view.trailingSection.start) return;
    const controller = paging.current = new AbortController();
    try {
      const view = await nextPage(card.input, card.view, controller.signal);
      if (!controller.signal.aborted) setCard({ ...card, view });
    } catch {
      if (!controller.signal.aborted) setError("Couldn’t load more items");
    } finally {
      if (paging.current === controller) paging.current = null;
    }
  }
  useEffect(() => { void loadMore(); }, [card, sectionCollapsed]);

  async function open(link: WidgetLink) {
    if (!card || completion.current) return;
    setError(undefined);
    try { await commands.widgetOpen(card.input.revision, link.commandId, link.argument ?? null); }
    catch { setError("Couldn’t open command"); }
  }

  async function complete(row: WidgetRow, confirmed = false) {
    if (!card || completion.current) return;
    if (row.complete?.confirm && !confirmed) return confirm(row);
    const { input } = card;
    const controller = new AbortController();
    completion.current = controller;
    setSaving(row.id);
    setError(undefined);
    confirm(undefined);
    try {
      const after = await runWidget(input, controller.signal, row.id);
      if (controller.signal.aborted) return;
      await commands.widgetCommit(input.revision, input.record, after);
      if (!controller.signal.aborted) invalidate();
    } catch {
      if (controller.signal.aborted) return;
      setError("Couldn’t save. Try again.");
      reload();
    } finally {
      completion.current = null;
      setSaving("");
    }
  }

  const { input, view } = card ?? {};
  const rows = view?.rows ?? [];
  const section = view?.trailingSection;
  const title = input?.spec.title ?? t("Widget");
  const fullTitle = input ? input.name + " · " + title : title;
  const pinLabel = grouped ? t(pinned ? "Unpin group" : "Pin group on top") : pinned ? t("Unpin from top") : t("Always on top");
  async function change(action: WidgetAction) {
    if (completion.current || changing) return;
    setChanging(true);
    try {
      if (action === "settings") await commands.openPreferences("widgets");
      else if (action === "collapse" || action === "expand") await commands.widgetCollapse(action === "collapse");
      else if (action === "detach") {
        await commands.widgetDetach();
        setGrouped(false);
      } else if (input) {
        if ((action === "small" && input.small) || (action === "medium" && !input.small)) return;
        await commands.configureWidget(input.plugin, input.spec.id, input.revision, action);
      }
    } catch { setError("Couldn’t update widget"); }
    finally { setChanging(false); }
  }

  async function drag(x: number, y: number, independent: boolean) {
    if (dragging.current) return;
    dragging.current = true;
    try { await commands.widgetDrag(x, y, independent); }
    catch { setError("Couldn’t move widget"); }
    finally {
      dragging.current = false;
      setSnapping(false);
    }
  }

  const renderRow = (row: WidgetRow) =>
    <div key={row.id} className="widget-item" data-saving={saving === row.id || undefined}>
      {row.leading && <div className="widget-leading" title={row.leading.label}>
        <small>{row.leading.label}</small>
        {row.leading.color && <i style={{ backgroundColor: row.leading.color }}/>}
      </div>}
      {row.complete && <button className="widget-check" title={row.complete.label}
        aria-label={row.complete.label + " " + row.title} disabled={!!saving}
        onClick={() => void complete(row)}><Check size={12}/></button>}
      {row.open ? <button title={row.title} className="widget-title" onClick={() => void open(row.open!)}>{row.title}</button>
        : <span className="widget-title">{row.title}</span>}
      {row.detail && <small data-urgent={row.urgent || undefined}>{row.detail}</small>}
    </div>;

  // Keep the header draggable while the previous card's actions are stale.
  const refreshing = !!card && card.generation !== revision;
  return <main className="desktop-widget" data-snapping={snapping || undefined} aria-busy={refreshing}
    data-small={input?.small || undefined} onContextMenu={event => {
      event.preventDefault();
      if (changing || saving || dragging.current) return;
      void commands.widgetMenu().catch(() => setError("Couldn’t open widget menu"));
    }}
    onMouseDown={event => { if (event.button === 0 && !(mac && event.ctrlKey)) event.preventDefault(); }}>
    <button className="widget-expand" title={t("Expand {0} · Drag to move", fullTitle)} aria-label={t("Expand {0}", fullTitle)}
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
      {input && <>
        <PluginIcon pluginId={input.plugin} icon={input.icon}/>
        <span className="widget-provider">{input.name}</span>
        <span aria-hidden="true">·</span>
      </>}
      <strong>{title}</strong>
    </button>
    <header onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || (mac && event.ctrlKey) || (event.target as Element).closest("button")) return;
      event.preventDefault();
      void drag(event.clientX, event.clientY, event.altKey);
    }}>
      {view?.month ? <MonthHeader value={view.month.value} browse={browse}/> :
        <>
          {input && <div className="widget-source" title={input.name}>
            <PluginIcon pluginId={input.plugin} icon={input.icon}/>
          </div>}
          <strong title={fullTitle}>{title}</strong>
          <span className="widget-summary">{view?.summary}</span>
        </>}
      {input && <>
        {grouped && <button aria-label={t("Detach widget")}
          title={t("Detach widget") + " · " + t("{0}-drag the header to move independently", mac ? "Option" : "Alt")}
          disabled={changing || !!saving} onClick={() => void change("detach")}>
          <Link2 size={16}/>
        </button>}
        {pinOwner && <button aria-label={pinLabel} title={pinLabel} aria-pressed={pinned} disabled={refreshing || changing || !!saving}
          onClick={() => void change(pinned ? "unpin" : "pin")}><Pin size={14}/></button>}
        <button aria-label={t("Collapse widget")} title={t("Collapse widget")} disabled={changing || !!saving}
          onClick={() => void change("collapse")}><Minimize2 size={14}/></button>
      </>}
    </header>
    {pending && <section className="widget-confirm" inert={refreshing}>
      <span>{pending.complete?.confirm}</span>
      <div><button onClick={() => confirm(undefined)}>{t("Cancel")}</button>
        <button onClick={() => void complete(pending, true)}>{pending.complete?.label}</button></div>
    </section>}
    {!pending && view?.progress !== undefined && <progress aria-label={t("Progress")} value={view.progress} max={1}/>}
    <section ref={content} className="widget-content" inert={refreshing} hidden={!!pending} onScroll={event => {
      if (event.currentTarget.clientHeight) scrollTop.current = event.currentTarget.scrollTop;
      void loadMore();
    }}>
      {view?.text && <p>{view.text}</p>}
      {view?.month && <MonthGrid month={view.month} open={open}/>}
      {rows.slice(0, section?.start).map(renderRow)}
      {section && rows.length >= section.start && <>
        <button className="widget-section" aria-expanded={!sectionCollapsed}
          onClick={() => setSectionCollapsed(value => !value)}>
          <ChevronDown size={13}/><span>{section.label}</span>
        </button>
        {!sectionCollapsed && rows.slice(section.start).map(renderRow)}
      </>}
    </section>
    {!pending && <footer inert={refreshing || changing} data-controls={!!view?.controls?.length || undefined}>
        {error ? <button role="alert" onClick={() => { setError(undefined); reload(); }}><RotateCw size={13}/>{t(error)}</button> : <>
          {view?.controls?.map(control => {
            const labels = control.options.filter(o => control.selected.includes(o.value)).map(o => o.label);
            const caption = control.kind === "filter"
              ? labels.length > 1 ? labels.length + " " + control.label : labels[0] ?? control.allLabel
              : control.label;
            const hint = labels.length ? control.label + " · " + labels.join(", ") : caption;
            return <button key={control.id} className={"widget-" + control.kind}
              aria-label={hint} title={hint} aria-haspopup="menu" disabled={!!saving}
              onClick={() => showChoices(control)}>
              {control.kind === "filter" ? <><span>{caption}</span><ChevronDown size={13}/></> : <ArrowUpDown size={15}/>}
            </button>;
          })}
          {view?.primary && <button title={view.primary.label} aria-label={view.primary.label}
            onClick={() => void open(view.primary!)}><Plus size={15}/>{!view.controls?.length && view.primary.label}</button>}
          {view?.secondary && <button title={view.secondary.label} aria-label={view.secondary.label}
            onClick={() => void open(view.secondary!)}>{!view.controls?.length && view.secondary.label}<ArrowUpRight size={15}/></button>}
        </>}
    </footer>}
  </main>;
}

function MonthHeader({ value, browse }: { value: string; browse: (month?: string) => void }) {
  const first = new Date(value + "-01T12:00:00");
  function move(delta: number) {
    const date = new Date(first.getFullYear(), first.getMonth() + delta, 1);
    browse(date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0"));
  }
  return <>
    <button className="month-name" title={t("Today")} onClick={() => browse()}>
      {first.toLocaleDateString(locale, { month: "short", year: "numeric" })}
    </button>
    <button aria-label={t("Previous month")} onClick={() => move(-1)}><ChevronLeft size={16}/></button>
    <button aria-label={t("Next month")} onClick={() => move(1)}><ChevronRight size={16}/></button>
  </>;
}

function MonthGrid({ month, open }: { month: NonNullable<WidgetView["month"]>; open: (link: WidgetLink) => void }) {
  const first = new Date(month.value + "-01T12:00:00");
  const offset = (first.getDay() + (locale === "zh-CN" ? 6 : 0)) % 7;
  return <div className="widget-month">
    {Array.from({ length: 7 }, (_, i) => {
      const day = new Date(first);
      day.setDate(1 - offset + i);
      return <small key={i}>{day.toLocaleDateString(locale, { weekday: "narrow" })}</small>;
    })}
    {month.days.map((day, i) => <button key={day.date} title={day.open.label}
      aria-current={new Date(day.date + "T12:00:00").toDateString() === new Date().toDateString() ? "date" : undefined}
      style={i ? undefined : {gridColumnStart: offset + 1}} onClick={() => open(day.open)}>
      {i+1}<span>{day.colors.map(color => <i key={color} style={{ background: color }}/>)}</span>
    </button>)}
  </div>;
}
