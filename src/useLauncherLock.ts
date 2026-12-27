import { t } from "./i18n.ts";
import { useLayoutEffect, useState } from "react";
import { commands } from "./bindings";
import { errorMessage } from "./preferences-client";

export type LauncherLock = { keepVisible: boolean; toggle: () => void };

const preferenceKey = "beam.pinnedPlugins";

function readPins(fallback?: Set<string>) {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(preferenceKey) ?? "[]");
    if (Array.isArray(ids)) return new Set<string>(ids.filter(id => typeof id === "string"));
  } catch { /* An unavailable preference store should never block search. */ }
  return new Set(fallback);
}

// The launcher and the expanded chat can both edit the same preference.
export function usePluginPin(pluginId: string | undefined, report: (message: string) => void): LauncherLock {
  const [pins, setPins] = useState(readPins);
  const keepVisible = !!pluginId && pins.has(pluginId);

  useLayoutEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === preferenceKey || event.key === null) setPins(readPins());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function toggle() {
    if (!pluginId) return;
    const next = readPins(pins);
    if (keepVisible) next.delete(pluginId);
    else next.add(pluginId);
    setPins(next);
    try {
      localStorage.setItem(preferenceKey, JSON.stringify([...next]));
    } catch {
      report(t("Could not save this window preference for next launch."));
    }
  }
  return { keepVisible, toggle };
}

export function useLauncherLock(
  pluginId: string | undefined, native: boolean, report: (message: string) => void,
): LauncherLock | undefined {
  const pin = usePluginPin(pluginId, report);
  const { keepVisible } = pin;

  useLayoutEffect(() => {
    if (!native) return;
    const apply = (value: boolean) => {
      void commands.setLauncherKeepVisible(value).catch(reason => report(errorMessage(reason)));
    };
    apply(keepVisible);
    if (!pluginId || keepVisible) return;

    // HTML attachment pickers bypass the native plugin dialog guard.
    const picker = (event: Event) => {
      if (event.target instanceof HTMLInputElement && event.target.type === "file") {
        apply(event.type === "click");
      }
    };
    const events = ["click", "change", "cancel"];
    for (const event of events) window.addEventListener(event, picker, true);
    return () => {
      for (const event of events) window.removeEventListener(event, picker, true);
    };
  }, [native, pluginId, keepVisible, report]);

  return pluginId ? pin : undefined;
}
