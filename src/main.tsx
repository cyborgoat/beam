/// <reference types="vite/client" />
import { t } from "./i18n.ts";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { createRoot } from "react-dom/client";
import "geist/css/sans.css";
import { listenForWorkspaceSwitches } from "./plugins/workspace";
import { App } from "./App";
import { lazy, Suspense } from "react";
import { defaultLauncherShortcuts, usePreferences } from "./preferences-client";
import "./styles.css";

const Capture = lazy(() => import("./Capture"));
const Widget = lazy(() => import("./widgets/Widget"));
const Reminders = lazy(() => import("./Reminders"));
const PreferencesPanel = lazy(() => import("./Preferences").then(module => ({ default: module.PreferencesPanel })));
const EditorWindow = lazy(() => import("./plugins/EditorWindow"));
const label = isTauri() ? getCurrentWebviewWindow().label : "main";
if (isTauri() && (label === "main" || label.startsWith("editor-"))) listenForWorkspaceSwitches();
const preferencesWindow = label === "preferences";

// Let the launcher search shortcut and Markdown editor handle Tab first.
// Elsewhere only forms, dialogs and the setup tour need native focus traversal.
if (!preferencesWindow && label !== "capture") {
  window.addEventListener("keydown", event => {
    if (event.key !== "Tab" || event.ctrlKey || event.altKey || event.metaKey ||
        event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.target instanceof Element && event.target.closest(
      'form:not(.ext-prompt), dialog, [role="dialog"], [role="alertdialog"], .launcher-shell.has-tutorial',
    )) return;
    event.preventDefault();
  });
}

// File drops belong to their target composer. Never navigate the webview to a dropped file.
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, event => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
}

if (import.meta.hot && isTauri() && label === "main") {
  const hot = import.meta.hot;
  hot.on("beam:install", async ({ id, token }) => {
    const { emit } = await import("@tauri-apps/api/event");
    await emit("beam://local-install", id);
    hot.send("beam:received", token);
  });
}

function Beam() {
  const { settings, setSettings, error } = usePreferences();
  if (label === "capture") return <Suspense fallback={null}><Capture /></Suspense>;
  if (label.startsWith("widget-")) return <Suspense fallback={null}><Widget /></Suspense>;
  if (label === "reminders") return <Suspense fallback={null}><Reminders /></Suspense>;
  if (label.startsWith("editor-")) {
    return <Suspense fallback={null}><EditorWindow launcherShortcuts={settings?.launcher_shortcuts ?? defaultLauncherShortcuts} /></Suspense>;
  }
  if (preferencesWindow) {
    const loading = <p className="preferences-loading" role="status">{error || t("Loading settings…")}</p>;
    return settings ? <Suspense fallback={loading}>
      <PreferencesPanel settings={settings} onChange={setSettings} />
    </Suspense> : loading;
  }
  return (
    <App
      settings={settings}
      preferencesReady={settings !== undefined || error !== ""}
      onPreferencesChange={setSettings}
    />
  );
}

createRoot(document.getElementById("root")!).render(<Beam />);
