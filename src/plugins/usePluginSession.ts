import { t } from "../i18n.ts";
import { listen } from "@tauri-apps/api/event";
import { AI_CHAT_ID } from "../ai/access";
import type { PluginView } from "@beam/plugin-sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LaunchArgument } from "../launcherActivation";
import type { SideContext, ToolRun } from "../ai/broker";
import type { PluginBundle } from "../bindings";
import { park, draftInput, resume, inactive } from "./privateSessions";
import { focusPrivateWindow, ownsWindow, WindowSession, type PrivateWindow } from "./privateWindow";
import { PluginSession, type PluginSessionCallbacks, type TabMount } from "./runtime";

export interface ActivePluginTarget {
  privateWindow?: PrivateWindow;
  pluginId: string;
  commandId: string;
  title: string;
  icon: string;
  argument: LaunchArgument;
  widgetSelections?: Record<string, string[]>;
  /** Editable launcher text. Unlike a Beam AI command argument, this is never sent on mount. */
  initialPrompt?: string;
  sideContext?: (chatId: string) => SideContext;
}

export function usePluginSession(
  target: ActivePluginTarget, revision: number, onPop: () => void, onToast: (message: string) => void,
  tab?: TabMount, onLock?: () => void, hidden = false, onDataChange?: PluginSessionCallbacks["onDataChange"], root?: React.RefObject<HTMLElement | null>,
) {
  const { pluginId, commandId, argument, sideContext, widgetSelections, privateWindow } = target;
  const sessionRef = useRef<PluginSession | null>(null);
  const onPopRef = useRef(onPop);
  onPopRef.current = onPop;

  const [runs, setRuns] = useState(() => new Map<string, ToolRun>());
  const [view, setView] = useState<PluginView | null>(null);
  const [windowView, setWindowView] = useState<PluginView | null>(null);
  const [bundle, setBundle] = useState<PluginBundle | null>(null);
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);
  const [acknowledgedEvent, setAcknowledgedEvent] = useState(0);

  useLayoutEffect(() => {
    let canOpenWindow = false;
    function reset() {
      setView(null);
      setWindowView(null);
      setStopped(false);
      setError("");
      setAcknowledgedEvent(0);
      setRuns(previous => previous.size ? new Map() : previous);
    }
    reset();
    setBundle(null);
    const inline = !tab && !sideContext && !privateWindow;
    const focus = inline && focusPrivateWindow(pluginId);
    if (focus) {
      let active = true;
      void focus.then(found => {
        if (!active) return;
        if (found) onPopRef.current();
        else onLock?.();
      }, () => { if (active) onPopRef.current(); });
      return () => { active = false; };
    }
    const callbacks: PluginSessionCallbacks = {
      onLoading() {
        reset();
        setGeneration((value) => value + 1);
      },
      onLoaded(bundle) {
        canOpenWindow = !!bundle.presentation && inline;
        setBundle(bundle);
      },
      onDataChange,
      onToolRun(chatId, run) {
        setRuns(previous => {
          const next = new Map(previous);
          if (run) next.set(chatId, run);
          else next.delete(chatId);
          return next;
        });
      },
      onRender(nextView, eventId) {
        if (eventId !== undefined) setAcknowledgedEvent(eventId);
        // The worker checkpoints the new document while the launcher keeps its current list.
        const separate = canOpenWindow && nextView.tab?.openInWindow;
        setWindowView(separate ? nextView : null);
        if (!separate) setView(nextView);
        setError("");
      },
      onError(message, fatal, eventId) {
        if (eventId !== undefined) setAcknowledgedEvent(eventId);
        setError(message);
        if (fatal && tab) {
          setStopped(true);
        } else if (fatal) {
          setView(null);
          setWindowView(null);
          setGeneration((value) => value + 1);
        }
      },
      onToast,
      onPop: () => onPopRef.current(),
    };
    const session = privateWindow ? new WindowSession(privateWindow, callbacks)
      : (inline && resume(pluginId, commandId, callbacks)) ||
        new PluginSession(pluginId, commandId, argument, callbacks, tab, sideContext, false, widgetSelections);
    sessionRef.current = session;
    const listeners = pluginId === AI_CHAT_ID ? ["beam://agent-settings", "beam://plugins-changed"].map(event =>
      listen(event, () => {
        session.discardUndo();
        setRuns(previous => new Map(previous));
      })) : [];
    listeners.push(listen<string>("beam://draft-error", ({ payload }) => {
      if (payload === pluginId) onToast(t("Recovery copy failed. Save your work before closing."));
    }));
    if (pluginId === AI_CHAT_ID) {
      listeners.push(listen<{ scope: string; ids: string[] }>("beam://chat-history", ({ payload }) => {
        session.dispatch({ type: "action", actionId: "history.sync", itemId: payload.scope, payload: payload.ids });
      }));
    }
    return () => {
      for (const stop of listeners) void stop.then(off => off(), () => {});
      if (sideContext || (pluginId === AI_CHAT_ID && !tab)) {
        session.bind(inactive);
        void session.finishChat();
      } else if (!inline) session.terminate();
      else if (!ownsWindow(session)) park(session, draftInput(root?.current ?? null));
      sessionRef.current = null;
    };
  }, [pluginId, commandId, argument, widgetSelections, onToast, tab, sideContext, onDataChange, privateWindow, root, onLock]);

  useEffect(() => {
    void sessionRef.current?.refresh();
  }, [pluginId, commandId, argument, widgetSelections, revision, onToast, sideContext, tab, onDataChange, privateWindow, root, onLock]);

  // A suspended WebView can miss notifications. Reconcile silently on resume
  // without treating an unchanged snapshot as an AI edit in the UI.
  useEffect(() => {
    if (tab?.index || (!bundle?.tools && !bundle?.has_widgets)) return;
    const resume = () => {
      if (!document.hidden) sessionRef.current?.dispatch({ type: "agent_data_change", documents: {} });
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [bundle?.tools, bundle?.has_widgets, tab]);

  // The launcher removes resumable views on hide. Other sensitive views
  // continue to lock immediately, independent of the launcher timeout.
  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (!session || tab || !(view?.sensitiveSession || windowView?.sensitiveSession)) return;
    const idleMs = 5 * 60_000;
    let deadline = Date.now() + idleMs;
    let ended = false;
    let timer: number;
    function end() {
      if (ended || sessionRef.current !== session) return;
      ended = true;
      if (session && ownsWindow(session)) return;
      setView(null);
      setWindowView(null);
      if (session instanceof WindowSession) return session.lock();
      session?.terminate();
      if (onLock) onLock();
      else onPopRef.current();
    }
    if (hidden && view?.privateSession) return onPopRef.current();
    if (hidden) return end();
    function check() {
      if (Date.now() >= deadline) end();
      else timer = window.setTimeout(check, deadline - Date.now());
    }
    function activity(event: Event) {
      if (Date.now() >= deadline) {
        event.stopImmediatePropagation();
        event.preventDefault();
        end();
      } else {
        deadline = Date.now() + idleMs;
      }
    }
    const events = ["keydown", "pointerdown", "wheel", "input"];
    for (const event of events) window.addEventListener(event, activity, true);
    // Background timers can be delayed. Refocusing alone isn't activity.
    function onFocus() {
      if (Date.now() >= deadline) end();
    }
    window.addEventListener("focus", onFocus);
    check();
    return () => {
      ended = true;
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, activity, true);
      window.removeEventListener("focus", onFocus);
    };
  }, [view?.sensitiveSession, windowView?.sensitiveSession, tab, generation, onLock, hidden]);

  const toolRun = view?.kind === "chat" && view.stopAction
    ? runs.get(view.sessions?.activeId ?? view.navigationKey ?? "") : undefined;
  return { sessionRef, view, windowView, bundle, stopped, error, setError, generation, acknowledgedEvent, toolRun };
}
