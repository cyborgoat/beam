import { listen } from "@tauri-apps/api/event";
import { AI_CHAT_ID } from "../ai/access";
import type { PluginView } from "@beam/plugin-sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LaunchArgument } from "../launcherActivation";
import type { SideContext, ToolRun } from "../ai/broker";
import type { PluginBundle } from "../bindings";
import { PluginSession, type TabMount } from "./runtime";

export interface ActivePluginTarget {
  pluginId: string;
  commandId: string;
  title: string;
  icon: string;
  argument: LaunchArgument;
  sideContext?: (chatId: string) => SideContext;
}

export function usePluginSession(target: ActivePluginTarget, revision: number, onPop: () => void, onToast: (message: string) => void, tab?: TabMount, onHandoff?: () => void) {
  const { pluginId, commandId, argument, sideContext } = target;
  const sessionRef = useRef<PluginSession | null>(null);
  const onPopRef = useRef(onPop);
  onPopRef.current = onPop;
  const handoffRef = useRef(onHandoff);
  handoffRef.current = onHandoff;

  const [runs, setRuns] = useState(() => new Map<string, ToolRun>());
  const [view, setView] = useState<PluginView | null>(null);
  const [bundle, setBundle] = useState<PluginBundle | null>(null);
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);
  const [acknowledgedEvent, setAcknowledgedEvent] = useState(0);

  useEffect(() => {
    setView(null);
    setError("");
    setBundle(null);
    setAcknowledgedEvent(0);
    const session = new PluginSession(pluginId, commandId, argument, {
      onLoading() {
        setStopped(false);
        setView(null);
        setError("");
        setAcknowledgedEvent(0);
        setGeneration((value) => value + 1);
      },
      onLoaded: setBundle,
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
        setView(nextView);
        setError("");
      },
      onError(message, fatal, eventId) {
        if (eventId !== undefined) setAcknowledgedEvent(eventId);
        setError(message);
        if (fatal && tab) {
          setStopped(true);
        } else if (fatal) {
          setView(null);
          setGeneration((value) => value + 1);
        }
      },
      onToast,
      onPop: () => onPopRef.current(),
      onHandoff: () => handoffRef.current?.(),
    }, tab, sideContext);
    sessionRef.current = session;
    const listeners = pluginId === AI_CHAT_ID ? ["beam://agent-settings", "beam://plugins-changed"].map(event =>
      listen(event, () => {
        session.discardUndo();
        setRuns(previous => new Map(previous));
      })) : [];
    return () => {
      for (const stop of listeners) void stop.then(off => off(), () => {});
      if (sideContext) void session.closeSideChat();
      else session.terminate();
      sessionRef.current = null;
    };
  }, [pluginId, commandId, argument, onToast, tab, sideContext]);

  useEffect(() => {
    void sessionRef.current?.refresh();
  }, [pluginId, commandId, argument, revision, onToast, sideContext]);

  // Private sessions survive app switching while visible. Hiding or expiring
  // the launcher must discard both the worker and its mounted inputs.
  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (!session || tab || !view?.sensitiveSession) return;
    const idleMs = 5 * 60_000;
    let deadline = Date.now() + idleMs;
    let ended = false;
    let timer: number;
    function end() {
      if (ended || sessionRef.current !== session) return;
      ended = true;
      session?.terminate();
      setView(null);
      onPopRef.current();
    }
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
    const stop = listen("launcher://hidden", end);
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
      void stop.then(off => off(), () => {});
    };
  }, [view?.sensitiveSession, tab, sessionRef, generation]);

  const toolRun = view?.kind === "chat" && view.stopAction
    ? runs.get(view.sessions?.activeId ?? view.navigationKey ?? "") : undefined;
  return { sessionRef, view, bundle, stopped, error, setError, generation, acknowledgedEvent, toolRun };
}
