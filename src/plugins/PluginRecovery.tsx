import { t } from "../i18n.ts";
import { Component, useLayoutEffect, useState, type ReactNode } from "react";
import { Lock, LockOpen, RotateCw, Settings } from "lucide-react";
import { usePluginPin, type LauncherLock } from "../useLauncherLock";
import { AI_CHAT_ID } from "../ai/access";
import { commands } from "../bindings";
import { errorMessage } from "../preferences-client";
import { Button } from "../ui/controls";
import type { ActivePluginTarget } from "./usePluginSession";

export function EditorWindowLock({ pluginId, report }: { pluginId: string; report: (message: string) => void }) {
  // Chat shares its launcher preference. Pinning a document window leaves its launcher list independent.
  const pin = usePluginPin(pluginId === AI_CHAT_ID ? pluginId : "editor:" + pluginId, report);
  useLayoutEffect(() => {
    void commands.setEditorAlwaysOnTop(pin.keepVisible).catch(reason => report(errorMessage(reason)));
  }, [pin.keepVisible, report]);
  return <WindowLock {...pin} expanded/>;
}

export function WindowLock({ keepVisible, toggle, expanded }: LauncherLock & { expanded?: boolean }) {
  const Icon = keepVisible ? Lock : LockOpen;
  const title = expanded ? (keepVisible ? t("Unpin from top") : t("Always on top"))
    : (keepVisible ? t("Hide when unfocused") : t("Keep on screen"));
  return <button type="button" className="icon-button ext-window-lock"
    aria-label={expanded ? t("Always on top") : t("Keep plugin window on screen")} aria-pressed={keepVisible}
    title={title}
    onMouseDown={event => event.preventDefault()} onClick={toggle}>
    <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
  </button>;
}

export function PluginRecovery({ target, message, back, retry, windowLock }: {
  windowLock?: LauncherLock;
  target: ActivePluginTarget;
  message: string;
  back: () => void;
  retry: () => void;
}) {
  const [error, setError] = useState("");
  return <section className="ext-render-error" role="alert" onKeyDown={event => {
    if (event.key === "Escape") { event.stopPropagation(); back(); }
  }}>
    <strong data-tauri-drag-region={windowLock && "deep"}>{target.title} {t("couldn’t continue")}</strong>
    <p>{message}</p>
    {error && <p>{error}</p>}
    <div>
      <Button autoFocus onClick={back}>{t("Back to Search")}</Button>
      <Button onClick={retry}><RotateCw size={12}/> {t("Restart Plugin")}</Button>
      <Button variant="ghost" onClick={() => void commands.openPreferences({ plugin: target.pluginId })
        .catch(reason => setError(errorMessage(reason)))}><Settings size={12}/> {t("Plugin Settings")}</Button>
    </div>
    {windowLock && <WindowLock {...windowLock} />}
  </section>;
}

export class PluginRenderBoundary extends Component<{
  children: ReactNode;
  fallback: ReactNode;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
