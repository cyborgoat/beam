import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { PluginView } from "@beam/plugin-sdk";
import { restorePosition, type EditorTab } from "./editorTransfer";
import type { usePluginFilter } from "./usePluginFilter";

type Options = {
  view: PluginView | null;
  tab?: EditorTab;
  active: boolean;
  moving: boolean;
  summonTick: number;
  hasPairedControls: boolean;
  overlay: string | null;
  filter: ReturnType<typeof usePluginFilter>;
  lastField: RefObject<Element | null>;
  contentRef: RefObject<HTMLDivElement | null>;
};

export function usePluginFocus({ view, tab, active, moving, summonTick, hasPairedControls,
  overlay, filter, lastField, contentRef }: Options) {
  const { filterId, filterInputRef } = filter;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const firstFormInputRef = useRef<HTMLInputElement>(null);
  const focusTarget = useCallback(() =>
    searchInputRef.current ?? contentRef.current?.querySelector<HTMLElement>(".ext-markdown-preview") ??
      contentRef.current?.querySelector<HTMLElement>("[data-field-focus] button, input[data-field-focus]") ??
      firstFormInputRef.current ?? contentRef.current?.querySelector("textarea") ?? contentRef.current, [contentRef]);

  const formLayout = view?.kind === "form" ? view.layout : undefined;
  const preview = view?.kind === "form" && view.markdownPreview;
  const previousSummon = useRef(summonTick);
  // The active layer owns focus. Do not refocus the editor on every worker render.
  const restoreWidgetFocus = useRef(false);
  useLayoutEffect(() => {
    const resuming = previousSummon.current !== summonTick;
    previousSummon.current = summonTick;
    if (!active || moving) return;
    if (!overlay && document.activeElement?.closest(".ext-side-chat")) return;
    // A shortcut can bring the same WebView back with its selection intact.
    // Only recover a field if the platform dropped DOM focus during the switch.
    if (resuming && !tab) {
      if (document.activeElement !== document.body) return;
      if (!overlay && lastField.current instanceof HTMLElement && lastField.current.isConnected) {
        lastField.current.focus({ preventScroll: true });
        return;
      }
    }
    if (tab?.position && view?.kind === "form" && view.editor && !preview && contentRef.current && !overlay) {
      restorePosition(contentRef.current, tab.position);
      tab.position = undefined;
      return;
    }
    if (!overlay && restoreWidgetFocus.current) {
      restoreWidgetFocus.current = false;
      if (lastField.current instanceof HTMLElement && lastField.current.isConnected) {
        lastField.current.focus({ preventScroll: true });
        return;
      }
    }
    if (overlay === "filter") filterInputRef.current?.focus();
    else if (!overlay) focusTarget()?.focus({ preventScroll: true });
  }, [active, moving, tab, view?.kind, view?.navigationKey, formLayout, preview, hasPairedControls, summonTick, lastField, focusTarget, overlay, filterId, filterInputRef, contentRef]);
  return { searchInputRef, firstFormInputRef, focusTarget, restoreWidgetFocus };
}
