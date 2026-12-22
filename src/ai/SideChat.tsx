import { clampWidth, setSideWidth, sideWidth, widthEvent } from "./sideWidth";
import { listen } from "@tauri-apps/api/event";
import { ExternalLink, LoaderCircle, SquarePen, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PluginView } from "@beam/plugin-sdk";
import { commands, type PluginNotification } from "../bindings";
import { errorMessage } from "../preferences-client";
import { usePluginSession } from "../plugins/usePluginSession";
import { Status, type Dispatch } from "../plugins/components/ViewTools";
import { matchesShortcut } from "../shortcuts";
import { ignoreKey } from "../useLauncherFocus";
import { History } from "../plugins/views/ChatSessions";
import { useDetach, type EditorTab } from "../plugins/editorTransfer";
import { AI_CHAT_ID, openAgentDestination } from "./access";
import { ChatTools } from "./ChatTools";
import type { Drafts } from "./chatDraft";
import type { SideContext } from "./broker";

const ChatBody = lazy(() => import("../plugins/views/ChatView"));
export const askShortcut = "mod+KeyJ";

type Props = {
  panel: RefObject<HTMLElement | null>;
  tab?: EditorTab;
  onHandoff: () => void;
  onTransferred: (hasOtherDrafts: boolean) => void;
  pluginId: string;
  name: string;
  kind: PluginView["kind"];
  item?: PluginView["aiCurrent"];
  placeholder?: string;
  open: boolean;
  active: boolean;
  toggle: () => void;
  onBusy: (busy: boolean) => void;
  onToast: (message: string) => void;
};

function WidthHandle({ panel }: Pick<Props, "panel">) {
  const [width, setWidth] = useState(sideWidth);
  const drag = useRef<{ x: number; width: number; scale: number } | null>(null);
  useLayoutEffect(() => {
    const sync = (e: Event) => setWidth((e as CustomEvent<number>).detail);
    window.addEventListener(widthEvent, sync);
    return () => window.removeEventListener(widthEvent, sync);
  }, []);
  useLayoutEffect(() => {
    panel.current?.style.setProperty("--ask-width", width + "px");
  }, [panel, width]);
  return <div className="ext-side-grip" role="separator" aria-orientation="vertical"
    aria-label="Quick AI width" aria-valuemin={300} aria-valuemax={520} aria-valuenow={width}
    tabIndex={0} title="Drag or use arrow keys to resize · Double-click to reset"
    onDoubleClick={() => setSideWidth(360)}
    onPointerDown={e => {
      if (e.button !== 0 || !panel.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const centered = panel.current.closest(".launcher-shell") && window.innerWidth > 696;
      drag.current = { x: e.screenX, width: panel.current.offsetWidth, scale: centered ? 2 : 1 };
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onPointerMove={e => {
      const d = drag.current;
      if (d) setSideWidth(clampWidth(d.width + (d.x - e.screenX) * d.scale));
    }}
    onKeyDown={e => {
      const step = e.shiftKey ? 32 : 8;
      const sizes: Record<string, number> = { ArrowLeft: width + step, ArrowRight: width - step, Home: 300, End: 520 };
      if (!Object.hasOwn(sizes, e.key)) return;
      e.stopPropagation();
      e.preventDefault();
      setSideWidth(clampWidth(sizes[e.key]));
    }}/>;
}

export function SideChat({ panel, tab, onHandoff, onTransferred, pluginId, name, kind, item, placeholder, open, active, toggle, onBusy, onToast }: Props) {
  const [drafts] = useState<Drafts>(() => new Map());
  const [filters, setFilters] = useState(() => new Map<string, ReadonlySet<string>>());
  // Use the originating conversation even if the user has switched chats.
  const context = useRef({ pluginId, kind, filters });
  context.current = { pluginId, kind, filters };
  const sideContext = useCallback((id: string): SideContext => ({
    pluginId: context.current.pluginId, view: context.current.kind,
    excluded: context.current.filters.get(id) ?? new Set(),
  }), []);
  const { view, bundle, sessionRef, error, setError, toolRun } = usePluginSession({
    pluginId: AI_CHAT_ID, commandId: "chat", title: "Quick AI", icon: "", argument: null, sideContext,
  }, 0, toggle, onToast);
  const chat = view?.kind === "chat" ? view : undefined;
  const busy = !!chat?.stopAction;
  const sessions = chat?.sessions;
  const id = sessions?.activeId ?? chat?.navigationKey ?? "";
  const current = sessions?.items.find(item => item.id === id);
  const excluded = filters.get(id) ?? new Set<string>();
  const working = busy || !!sessions?.items.some(item => item.busy);
  const ready = !!chat && !chat.setupRequired;
  const dispatch: Dispatch = event => sessionRef.current?.dispatch(event);
  const action = (actionId: string, itemId?: string) => dispatch({ type: "action", actionId, itemId });
  const { moving, detach } = useDetach(ready && !busy, true, bundle, sessionRef, panel, () => {
    drafts.delete(id);
    action("transferred");
    onTransferred([...drafts.values()].some(Boolean));
  }, setError, drafts);
  useEffect(() => { onBusy(working); }, [onBusy, working]);
  useEffect(() => {
    if (!tab) return;
    tab.finishSideChat = () => sessionRef.current?.closeSideChat();
    return () => { delete tab.finishSideChat; };
  }, [tab, sessionRef]);
  useEffect(() => {
    const stop = listen<PluginNotification>("beam://plugins-changed", ({ payload }) => {
      if (payload.id === AI_CHAT_ID) void sessionRef.current?.refresh();
    });
    return () => { void stop.then(unlisten => unlisten()); };
  }, [sessionRef]);
  useLayoutEffect(() => {
    if (open && active) (panel.current?.querySelector("textarea") ?? panel.current)?.focus({ preventScroll: true });
  }, [open, active, panel, chat?.navigationKey]);

  const visible = open && active;
  return <aside ref={panel} aria-label="Quick AI" className="ext-side-chat" tabIndex={-1}
    data-open={visible || undefined} inert={!visible || moving} aria-busy={moving} onKeyDown={event => {
      if (ignoreKey(event) || (event.target as Element).closest(".ui-dialog, .ext-chat-popover, .ext-tools-trigger[aria-expanded=true], .ext-history-trigger[aria-expanded=true]")) return;
      if (event.key === "Escape" || matchesShortcut(event, askShortcut)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) toggle();
      }
    }}>
    <WidthHandle panel={panel}/>
    <div className="ext-topbar ext-side-header">
      <div title={current?.title ?? "Quick AI"}>
        <strong dir="auto">{current?.updatedAt ? current.title : "Quick AI"}</strong>
        <small title={name}>{name}</small>
      </div>
      {visible && ready && <>
        <ChatTools local={{ excluded, busy, toggle(providerId, enabled) {
          const next = new Set(excluded);
          if (enabled) next.delete(providerId);
          else next.add(providerId);
          if (!enabled) sessionRef.current?.discardUndo(id);
          setFilters(new Map(filters).set(id, next));
        } }} />
        <button className="icon-button" aria-label="New chat" title="New chat"
          onClick={() => {
            const blank = sessions?.items.find(item => !item.updatedAt && !drafts.get(item.id));
            if (blank) action("select", blank.id);
            else action("new", id);
            panel.current?.querySelector("textarea")?.focus();
          }}>
          <SquarePen size={15} />
        </button>
        {sessions && <History sessions={sessions} sidebarDrafts={drafts} dispatch={dispatch} />}
        <button className="icon-button" aria-label="Open in AI Chat" disabled={busy || moving}
          title={busy ? "Finish or stop this reply first" : "Open in AI Chat"}
          onClick={() => void detach(false)}>
          {moving ? <LoaderCircle size={15} className="spin" /> : <ExternalLink size={15} />}
        </button>
      </>}
      <button className="icon-button" title="Collapse Quick AI (Esc)" aria-label="Collapse Quick AI"
        onClick={toggle}><X size={15} /></button>
    </div>
    {error && <Status status={{ kind: "error", message: error }} />}
    {chat?.setupRequired || (!chat && error) ?
      <button className="toolbar-button" onClick={() => void commands.openPreferences({ plugin: AI_CHAT_ID }).then(onHandoff)
        .catch(reason => setError(errorMessage(reason)))}>Open AI Chat Settings</button>
      : chat ? <Suspense fallback={null}>
        <ChatBody view={chat} toolRun={toolRun} drafts={drafts} ai={{ session: sessionRef, pluginId, current: item, placeholder: placeholder ?? "Ask about " + name + "…", excluded: filters.get(id) }} sidebar actionsTrigger={null} feedback={null} grip={null}
          dispatch={dispatch}
          run={(action, itemId) => {
            if (action.id.startsWith("agent.open.") && action.payload) {
              void openAgentDestination(action.payload)
                .then(handoff => { if (handoff) onHandoff(); })
                .catch(reason => setError(errorMessage(reason)));
            } else sessionRef.current?.dispatch({ type: "action", actionId: action.id, itemId });
          }} />
      </Suspense> : <Status status={{ kind: "loading", message: "Opening Quick AI…" }} />}
  </aside>;
}
