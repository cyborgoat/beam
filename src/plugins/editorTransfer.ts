import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { TabMetadata } from "@beam/plugin-sdk";
import { commands, type PluginBundle } from "../bindings";
import { errorMessage } from "../preferences-client";
import type { PluginSession, TabMount } from "./runtime";

export interface EditorPosition {
  field: number;
  start: number | null;
  end: number | null;
  scroll: number;
  panel: number;
}

export interface TransferPayload {
  tab: TabMetadata;
  snapshot: string;
  position?: EditorPosition;
}

export interface EditorTab extends TabMount {
  position?: EditorPosition;
  onReady(session: PluginSession, tab: TabMetadata | undefined, bundle: PluginBundle): void;
  onFailure(error: string): void;
}

const fields = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea"));

export function capturePosition(root: HTMLElement, field: Element | null): EditorPosition | undefined {
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  const index = fields(root).indexOf(field);
  if (index < 0) return;
  return { field: index, start: field.selectionStart, end: field.selectionEnd, scroll: field.scrollTop,
    panel: root.querySelector(".ext-scroll")?.scrollTop ?? 0 };
}

export function restorePosition(root: HTMLElement, position: EditorPosition) {
  const field = fields(root)[position.field];
  if (!field) return;
  field.focus({ preventScroll: true });
  if (position.start !== null && position.end !== null) field.setSelectionRange(position.start, position.end);
  field.scrollTop = position.scroll;
  const panel = root.querySelector(".ext-scroll");
  if (panel) panel.scrollTop = position.panel;
}

export function useDetach(
  enabled: boolean, bundle: PluginBundle | null, session: RefObject<PluginSession | null>,
  root: RefObject<HTMLDivElement | null>, onPop: () => void, setError: (message: string) => void,
) {
  const attempted = useRef(false);
  const busy = useRef(false);
  const lastField = useRef<Element | null>(null);
  const [moving, setMoving] = useState(false);
  const detach = useCallback(async (automatic: boolean) => {
    const source = session.current;
    if (!enabled || !source || !bundle || busy.current || !root.current) return;
    busy.current = true;
    const position = automatic ? undefined : capturePosition(root.current, lastField.current);
    root.current.querySelector<HTMLElement>(":focus")?.blur();
    setMoving(true);
    try {
      const { snapshot, tab } = await source.checkpoint(true);
      if (!tab || snapshot === undefined || source !== session.current) throw new Error("This editor has changed.");
      const moved = await commands.openPluginTab(source.pluginId, source.commandId, bundle.revision,
        JSON.stringify({ snapshot, tab, position } satisfies TransferPayload), automatic);
      if (moved && source === session.current) {
        onPop();
        return;
      }
    } catch (reason) {
      if (source === session.current) setError(errorMessage(reason));
    } finally {
      busy.current = false;
      setMoving(false);
    }
    requestAnimationFrame(() => {
      if (root.current && position) restorePosition(root.current, position);
      else root.current?.querySelector<HTMLElement>("textarea,input")?.focus();
    });
  }, [enabled, bundle, session, root, onPop, setError]);

  useLayoutEffect(() => {
    if (!enabled) attempted.current = false;
    else if (!attempted.current) {
      attempted.current = true;
      if (bundle?.window_open) void detach(true);
    }
  }, [enabled, bundle, detach]);
  return { moving, detach, lastField };
}
