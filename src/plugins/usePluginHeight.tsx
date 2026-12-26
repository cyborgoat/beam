import { t } from "../i18n.ts";
import { GripHorizontal } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

// Reserve 52px for launcher padding and 12px below the window.
const maxPanelHeight = 820;
const automaticMinHeight = 420;
const minHeight = 300;
const step = 24;

export function usePluginHeight(
  panel: RefObject<HTMLDivElement | null>,
  pluginId: string,
  preferred?: number,
  sideOpen = false,
) {
  const key = "beam.pluginHeight." + pluginId;
  const [saved, setSaved] = useState(() => Number(localStorage.getItem(key)) || undefined);
  const [draft, setDraft] = useState<number>();
  const drag = useRef<{ id: number; y: number; height: number } | null>(null);
  const [measured, setMeasured] = useState(minHeight);
  // A wider workspace gets its own temporary height. Keep the plugin preference intact.
  const [sideHeight, setSideHeight] = useState<number>();
  const manual = draft ?? (sideOpen ? sideHeight ?? Math.max(700, saved ?? measured) : saved);

  // CSS handles late previews and content changes. Observe only to keep the
  // grip's accessible value and drag starting point in sync with the panel.
  const automatic = preferred !== undefined && manual === undefined;
  useLayoutEffect(() => {
    const element = panel.current;
    if (!automatic || !element) return;
    const observer = new ResizeObserver(([entry]) => {
      setMeasured(Math.round(entry.contentRect.height));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [automatic, panel]);

  if (preferred === undefined && !sideOpen) return {};

  const maxHeight = Math.max(minHeight, Math.min(maxPanelHeight, window.screen.availHeight - 64));
  const clamp = (value: number) => Math.round(Math.max(minHeight, Math.min(value, maxHeight)));
  const height = clamp(manual ?? measured);
  const limit = clamp(preferred ?? maxPanelHeight);
  const style = automatic ? { minHeight: Math.min(automaticMinHeight, limit), maxHeight: limit } : { height };

  function save(value?: number) {
    const next = value === undefined ? undefined : clamp(value);
    if (sideOpen) return setSideHeight(next);
    if (next === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, String(next));
    setSaved(next);
  }

  const grip = <button
    type="button"
    role="separator"
    aria-label={t("Plugin height")}
    aria-orientation="horizontal"
    aria-valuemin={minHeight}
    aria-valuemax={maxHeight}
    aria-valuenow={height}
    aria-valuetext={t("{0} pixels", height)}
    title={t("Drag to resize · Double-click to fit content")}
    className="ext-resize"
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, y: event.screenY, height };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start?.id === event.pointerId) setDraft(clamp(start.height + event.screenY - start.y));
    }}
    onPointerUp={event => {
      const start = drag.current;
      if (start?.id === event.pointerId && start.y !== event.screenY) {
        save(start.height + event.screenY - start.y);
      }
    }}
    onLostPointerCapture={() => {
      drag.current = null;
      setDraft(undefined);
    }}
    onDoubleClick={() => save()}
    onKeyDown={event => {
      switch (event.key) {
        case "ArrowUp": save(height - step); break;
        case "ArrowDown": save(height + step); break;
        case "Home": save(minHeight); break;
        case "End": save(maxHeight); break;
        case "Enter": save(); break;
        default: return;
      }
      event.preventDefault();
    }}
  >
    <GripHorizontal size={18} aria-hidden="true"/>
  </button>;

  return { height, grip, style };
}
