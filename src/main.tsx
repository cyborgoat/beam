import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { createRoot } from "react-dom/client";
import "geist/css/sans.css";
import { App } from "./App";
import { PreferencesPanel } from "./Preferences";
import { defaultLauncherShortcuts, usePreferences } from "./preferences-client";
import "./styles.css";

const preferencesWindow = isTauri() && getCurrentWebviewWindow().label === "preferences";

function Beam() {
  const { settings, setSettings, error } = usePreferences();
  if (preferencesWindow) {
    return settings ? <PreferencesPanel settings={settings} onChange={setSettings} />
      : <p className="preferences-loading" role="status">{error || "Loading settings…"}</p>;
  }
  return (
    <App
      shortcut={settings?.active_shortcut ?? null}
      launcherShortcuts={settings?.launcher_shortcuts ?? defaultLauncherShortcuts}
      tutorialCompleted={settings?.tutorial_completed ?? true}
      preferencesReady={settings !== undefined || error !== ""}
      onPreferencesChange={setSettings}
    />
  );
}

createRoot(document.getElementById("root")!).render(<Beam />);
