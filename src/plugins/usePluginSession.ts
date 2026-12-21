import type { PluginView } from "@beam/plugin-sdk";
import { useEffect, useRef, useState } from "react";
import type { LaunchArgument } from "../launcherActivation";
import type { PluginBundle } from "../bindings";
import { PluginSession, type TabMount } from "./runtime";

export interface ActivePluginTarget {
  pluginId: string;
  commandId: string;
  title: string;
  icon: string;
  argument: LaunchArgument;
}

export function usePluginSession(target: ActivePluginTarget, revision: number, onPop: () => void, onToast: (message: string) => void, tab?: TabMount, onHandoff?: () => void) {
  const { pluginId, commandId, argument } = target;
  const sessionRef = useRef<PluginSession | null>(null);
  const onPopRef = useRef(onPop);
  onPopRef.current = onPop;
  const handoffRef = useRef(onHandoff);
  handoffRef.current = onHandoff;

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
    }, tab);
    sessionRef.current = session;
    return () => {
      session.terminate();
      sessionRef.current = null;
    };
  }, [pluginId, commandId, argument, onToast, tab]);

  useEffect(() => {
    void sessionRef.current?.refresh();
  }, [pluginId, commandId, argument, revision, onToast]);

  return { sessionRef, view, bundle, stopped, error, setError, generation, acknowledgedEvent };
}
