import { useEffect, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { listen } from "@tauri-apps/api/event";
import { ArrowUpRight, Check, Minus, Pin, Plus, RotateCw } from "lucide-react";
import type { WidgetView, WidgetLink, WidgetRow } from "@beam/plugin-sdk";
import { commands, type WidgetInput_Serialize as Input } from "../bindings";
import { runWidget } from "./worker";
import "./widget.css";

type Card = { input: Input; view?: WidgetView; generation: number };

export default function Widget() {
  const [card, setCard] = useState<Card>();
  const [error, setError] = useState("");
  const [pending, confirm] = useState<WidgetRow>();
  const [saving, setSaving] = useState("");
  const completion = useRef<AbortController | null>(null);
  const [changing, setChanging] = useState(false);
  const [revision, refresh] = useState(0);
  const reload = () => refresh(n => n + 1);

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
      if (screenId !== previous || resumed) {
        void commands.widgetPosition(true).catch(() => setError("Couldn’t restore position"));
      }
      if (resumed || zone !== offset) reload();
      last = now;
      offset = zone;
      previous = screenId;
    }, 60000);
    const webview = getCurrentWebviewWindow();
    let moved: number;
    const position = webview.onMoved(() => {
      window.clearTimeout(moved);
      moved = window.setTimeout(() => void commands.widgetPosition(false).catch(() => setError("Couldn’t save position")), 250);
    });
    const stop = listen("beam://widget-refresh", reload);
    void stop.then(reload, () => setError("Couldn’t watch widget changes"));
    return () => {
      window.clearTimeout(moved);
      window.clearInterval(clock);
      for (const listener of [position, stop]) void listener.then(off => off(), () => {});
    };
  }, []);

  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    confirm(undefined);
    async function update() {
      const input = await commands.widgetInput();
      if (signal.aborted) return;
      let view: WidgetView;
      try {
        view = await runWidget(input, signal);
      } catch {
        if (signal.aborted) return;
        setCard({ input, generation: revision });
        setError("Couldn’t load widget");
        return;
      }
      if (signal.aborted) return;
      setCard({ input, view, generation: revision });
      setError(message => message === "Couldn’t load widget" ? "" : message);
      if (view.refreshAt) timer = window.setTimeout(reload, Math.min(86400000, Math.max(60000, view.refreshAt - Date.now())));
    }
    void update().catch(() => {
      if (!signal.aborted) { setCard(undefined); setError("Couldn’t load widget"); }
    });
    return () => {
      controller.abort();
      completion.current?.abort();
      window.clearTimeout(timer);
    };
  }, [revision]);

  async function open(link: WidgetLink) {
    if (!card || completion.current) return;
    setError("");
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
    setError("");
    confirm(undefined);
    try {
      const after = await runWidget(input, controller.signal, row.id);
      if (controller.signal.aborted) return;
      await commands.widgetCommit(input.revision, input.record, after);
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
  const pinLabel = input?.pinned ? "Unpin from top" : "Always on top";
  async function change(action: "hide" | "pin" | "unpin") {
    if (!input || completion.current || changing) return;
    setChanging(true);
    try {
      await commands.configureWidget(input.plugin, input.spec.id, input.revision, action);
    } catch { setError("Couldn’t update widget"); }
    finally { setChanging(false); }
  }

  // Keep the last card visible during refresh, without accepting stale actions.
  const refreshing = !!card && card.generation !== revision;
  return <main className="desktop-widget" inert={refreshing} aria-busy={refreshing}
    data-small={input?.small || undefined} onMouseDown={e => {
    if (!(e.target as Element).closest("[data-tauri-drag-region]")) e.preventDefault();
  }}>
    <header data-tauri-drag-region>
      <strong>{input?.spec.title ?? "Widget"}</strong>
      <span>{view?.summary}</span>
      {input && <>
        <button aria-label={pinLabel} title={pinLabel} aria-pressed={input.pinned} disabled={changing || !!saving}
          onClick={() => void change(input.pinned ? "unpin" : "pin")}><Pin size={14}/></button>
        <button aria-label="Hide widget" title="Hide widget" disabled={changing || !!saving}
          onClick={() => void change("hide")}><Minus size={16}/></button>
      </>}
    </header>
    {pending ? <section className="widget-confirm">
      <span>{pending.complete?.confirm}</span>
      <div><button onClick={() => confirm(undefined)}>Cancel</button>
        <button onClick={() => void complete(pending, true)}>Complete</button></div>
    </section> : <>
      {view?.progress !== undefined && <progress aria-label="Progress" value={view.progress} max={1}/>}
      <section className="widget-content">
        {view?.text && <p>{view.text}</p>}
        {view?.rows?.slice(0, input?.small ? 3 : 5).map(row =>
          <div key={row.id} className="widget-item" data-saving={saving === row.id || undefined}>
            {row.complete && <button className="widget-check" title={row.complete.label}
              aria-label={row.complete.label + " " + row.title} disabled={!!saving}
              onClick={() => void complete(row)}><Check size={12}/></button>}
            {row.open ? <button title={row.title} className="widget-title" onClick={() => void open(row.open!)}>{row.title}</button>
              : <span className="widget-title">{row.title}</span>}
            {row.detail && <small data-urgent={row.urgent || undefined}>{row.detail}</small>}
          </div>)}
      </section>
      <footer>
        {error ? <button role="alert" onClick={() => { setError(""); reload(); }}><RotateCw size={13}/>{error}</button> : <>
          {view?.primary && <button onClick={() => void open(view.primary!)}><Plus size={14}/>{view.primary.label}</button>}
          {view?.secondary && <button onClick={() => void open(view.secondary!)}>{view.secondary.label}<ArrowUpRight size={13}/></button>}
        </>}
      </footer>
    </>}
  </main>;
}
