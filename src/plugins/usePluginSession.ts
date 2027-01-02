import { t } from "../i18n.ts";
import { listen } from "@tauri-apps/api/event";
import { AI_CHAT_ID } from "../ai/access";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { LaunchArgument } from "../launcherActivation";
import type { SideContext } from "../ai/broker";
import type { ModuleInfo, PluginNotification } from "../bindings";
import { loading, sessionError, sessionRender } from "./sessionState";
import { park, draftInput, resume, inactive } from "./privateSessions";
import { focusPrivateWindow, ownsWindow, WindowSession, type PrivateWindow } from "./privateWindow";
import { PluginSession, type PluginSessionCallbacks, type TabMount } from "./runtime";

interface SessionTarget {
  privateWindow?: PrivateWindow;
  pluginId: string;
  commandId: string;
  argument: LaunchArgument;
  widgetSelections?: Record<string, string[]>;
  sideContext?: (chatId: string) => SideContext;
}

export interface ActivePluginTarget extends SessionTarget {
  title: string;
  icon: string;
  /** Editable launcher text. Unlike a Beam AI command argument, this is never sent on mount. */
  initialPrompt?: string;
}

export function usePluginSession(
  target: SessionTarget & { settings?: boolean }, refreshKey: number | ModuleInfo,
  pop: () => void, toast: (message: string) => void,
  tab?: TabMount, onLock?: () => void, hidden = false, onDataChange?: PluginSessionCallbacks["onDataChange"], root?: React.RefObject<HTMLElement | null>,
) {
  const { pluginId, commandId, argument, sideContext, widgetSelections, privateWindow, settings = false } = target;
  const sessionRef = useRef<PluginSession | null>(null);
  const onPop = useEffectEvent(pop);
  const onToast = useEffectEvent(toast);
  const [attempt, restart] = useReducer(n => n + 1, 0);
  const [state, update] = useState(loading);
  const { generation, view, windowView, bundle, runs } = state;
  const setError = useCallback((error: string) => {
    update(s => s.generation === generation && !s.stopped && error !== s.error ? { ...s, error } : s);
  }, [generation]);

  useLayoutEffect(() => {
    update(s => loading(s.generation + 1));
    const inline = !settings && !tab && !sideContext && !privateWindow;
    const focus = inline && focusPrivateWindow(pluginId);
    if (focus) {
      let active = true;
      void focus.then(found => {
        if (!active) return;
        if (found) onPop();
        else onLock?.();
      }, () => { if (active) onPop(); });
      return () => { active = false; };
    }
    const callbacks: PluginSessionCallbacks = {
      onPop, onToast, onDataChange,
      onLoading() { update(s => loading(s.generation + 1, s.bundle)); },
      onLoaded(bundle) { update(s => ({ ...s, bundle })); },
      onRender(view, id) { update(s => sessionRender(s, view, id, inline)); },
      onError(message, fatal, id) {
        update(s => sessionError(s, message, id, fatal, !!tab || (settings && s.view?.kind === "form")));
      },
      onToolRun(chatId, run) {
        update(s => {
          const runs = new Map(s.runs);
          if (run) runs.set(chatId, run);
          else runs.delete(chatId);
          return { ...s, runs };
        });
      },
    };
    const session = privateWindow ? new WindowSession(privateWindow, callbacks)
      : (inline && resume(pluginId, commandId, callbacks)) ||
        new PluginSession(pluginId, commandId, argument, callbacks, tab, sideContext, settings, widgetSelections);
    sessionRef.current = session;
    const listeners = settings ? [] : [listen<string>("beam://draft-error", ({ payload }) => {
      if (session === sessionRef.current && payload === pluginId) onToast(t("Recovery copy failed. Save your work before closing."));
    })];
    if (!settings && pluginId === AI_CHAT_ID) {
      for (const event of ["beam://agent-settings", "beam://plugins-changed"]) {
        listeners.push(listen<PluginNotification>(event, ({ payload }) => {
          if (session !== sessionRef.current) return;
          session.discardUndo();
          update(s => ({ ...s })); // Refresh the undo action read from the broker.
          if (sideContext && event === "beam://plugins-changed" && payload.id === pluginId) void session.refresh();
        }));
      }
      listeners.push(listen<{ scope: string; ids: string[] }>("beam://chat-history", ({ payload }) => {
        if (session === sessionRef.current)
          session.dispatch({ type: "action", actionId: "history.sync", itemId: payload.scope, payload: payload.ids });
      }));
    }
    return () => {
      for (const stop of listeners) void stop.then(off => off(), () => {});
      if (sideContext || (pluginId === AI_CHAT_ID && inline)) {
        session.bind(inactive);
        void session.finishChat();
      } else if (!inline) session.terminate();
      else if (!ownsWindow(session)) park(session, draftInput(root?.current ?? null));
      sessionRef.current = null;
    };
  }, [pluginId, commandId, argument, widgetSelections, tab, sideContext, onDataChange, privateWindow, root, onLock, settings, attempt]);

  useEffect(() => {
    void sessionRef.current?.refresh();
  }, [pluginId, commandId, argument, widgetSelections, tab, sideContext, onDataChange, privateWindow, root, onLock, settings, attempt, refreshKey]);

  // A suspended WebView can miss notifications. Reconcile silently on resume
  // without treating an unchanged snapshot as an AI edit in the UI.
  useEffect(() => {
    if (settings || tab?.index || (!bundle?.tools && !bundle?.has_widgets)) return;
    const resume = () => {
      if (!document.hidden) sessionRef.current?.dispatch({ type: "agent_data_change", documents: {} });
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [bundle?.tools, bundle?.has_widgets, tab, settings]);

  // The launcher removes resumable views on hide. Other sensitive views
  // continue to lock immediately, independent of the launcher timeout.
  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (!session || settings || tab || !(view?.sensitiveSession || windowView?.sensitiveSession)) return;
    const idleMs = 5 * 60_000;
    let deadline = Date.now() + idleMs;
    let ended = false;
    let timer: number;
    function end() {
      if (ended || sessionRef.current !== session) return;
      ended = true;
      if (session && ownsWindow(session)) return;
      update(s => loading(s.generation + 1, s.bundle));
      if (session instanceof WindowSession) return session.lock();
      session?.terminate();
      if (onLock) onLock();
      else onPop();
    }
    if (hidden && view?.privateSession) return onPop();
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
  }, [view?.sensitiveSession, windowView?.sensitiveSession, view?.privateSession, tab, settings, generation, onLock, hidden]);

  const toolRun = view?.kind === "chat" && view.stopAction
    ? runs.get(view.sessions?.activeId ?? view.navigationKey ?? "") : undefined;
  return { ...state, sessionRef, setError, restart, toolRun };
}
