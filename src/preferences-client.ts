import { applyLocale } from "./i18n.ts";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { commands, MAC_LAUNCHER_SHORTCUTS, WINDOWS_LAUNCHER_SHORTCUTS, type LauncherShortcuts, type Preferences } from "./bindings";
import { mac } from "./shortcuts";
import { resetStorage } from "./preferences/resetStorage";

export { mac, formatShortcutParts, formatShortcut, isEmptyBackspace, matchesShortcut } from "./shortcuts";

export const DEFAULT_OPACITY = 95;
export const MIN_OPACITY = 35;
export const MAX_OPACITY = 100;

export const defaultLauncherShortcuts: LauncherShortcuts = mac ? MAC_LAUNCHER_SHORTCUTS : WINDOWS_LAUNCHER_SHORTCUTS;

export function applyUiOpacity(value: number) {
  const clamped = Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(value)));
  const panel = Math.min(100, clamped + 8);
  document.documentElement.style.setProperty("--ui-opacity", `${clamped}%`);
  document.documentElement.style.setProperty("--panel-opacity", `${panel}%`);
  return clamped;
}

export function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function usePreferences() {
  const [settings, updateSettings] = useState<Preferences>();
  const setSettings = useCallback((next: Preferences) => {
    applyLocale(next.locale);
    updateSettings(next);
  }, []);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isTauri()) return;

    let active = true;
    let eventReceived = false;
    let stop: (() => void) | undefined;
    void listen<Preferences>("beam://preferences-changed", ({ payload }) => {
      eventReceived = true;
      if (active) setSettings(payload);
    }).then(async (unsubscribe) => {
      if (!active) {
        unsubscribe();
        return;
      }
      stop = unsubscribe;
      const initial = await commands.preferences();
      if (active && initial.reset_ui) {
        resetStorage(localStorage);
        resetStorage(sessionStorage);
        // Drop in-memory icon, lock and layout caches as well.
        window.location.reload();
        return;
      }
      if (active && !eventReceived) setSettings(initial);
    }).catch((reason: unknown) => {
      if (active) setError(errorMessage(reason));
    });
    return () => {
      active = false;
      stop?.();
    };
  }, [setSettings]);

  const appearance = settings?.appearance ?? "system";
  const opacity = settings?.opacity ?? DEFAULT_OPACITY;
  useLayoutEffect(() => {
    applyUiOpacity(opacity);
  }, [opacity]);

  useLayoutEffect(() => {
    const scheme = window.matchMedia("(prefers-color-scheme: light)");
    function apply() {
      const theme = appearance === "system" ? (scheme.matches ? "light" : "dark") : appearance;
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme);
    }
    apply();
    if (appearance === "system") {
      scheme.addEventListener("change", apply);
      return () => scheme.removeEventListener("change", apply);
    }
  }, [appearance]);

  return { settings, setSettings, error };
}
