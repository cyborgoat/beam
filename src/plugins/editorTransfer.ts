import { t } from "../i18n.ts";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Inverse } from "../ai/broker";
import type { ChatDraft, Drafts } from "../ai/chatDraft";
import type { ImageFile } from "./editorTabs";
import type { PluginView, TabMetadata, WorkspaceFolderChange } from "@beam/plugin-sdk";
import { commands, type PluginBundle } from "../bindings";
import { errorMessage } from "../preferences-client";
import { detachPrivate } from "./privateWindow";
import type { PluginSession, TabMount } from "./runtime";

export interface EditorPosition {
  field: number;
  source?: boolean;
  richOffset?: number;
  start: number | null;
  end: number | null;
  scroll: number;
  panel: number;
}

export interface TransferPayload {
  submit?: boolean;
  undo?: Inverse[];
  draft?: { sessionId: string; content: ChatDraft };
  tab: TabMetadata;
  snapshot?: string;
  position?: EditorPosition;
}

export interface EditorChat {
  open: boolean;
  busy: boolean;
  show(): void;
  hide(): void;
}

export interface EditorTab extends TabMount {
  image?: ImageFile;
  onFolderChange?(folder: WorkspaceFolderChange): void;
  focus?: () => void;
  toast?: (message: string) => void;
  keep?: () => void;
  draft?: TransferPayload["draft"];
  chatDrafts?: Drafts;
  position?: EditorPosition;
  onReady(session: PluginSession, view: PluginView, bundle: PluginBundle): void;
  onFailure(error: string): void;
}

// A sidebar can contribute search and prompt inputs inline. Detached windows
// render it outside the editor, so only form fields have stable positions.
const fields = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(".ext-form input, .ext-form textarea"));

export function capturePosition(root: HTMLElement, field: Element | null): EditorPosition | undefined {
  if (field?.matches(".markdown-editable[contenteditable=true]")) {
    const selection = document.getSelection();
    const range = document.createRange();
    range.selectNodeContents(field);
    if (selection?.anchorNode && field.contains(selection.anchorNode))
      range.setEnd(selection.anchorNode, selection.anchorOffset);
    return { field: -1, richOffset: range.toString().length, start: null, end: null,
      scroll: field.closest(".markdown-rich")?.scrollTop ?? 0, panel: root.querySelector(".ext-scroll")?.scrollTop ?? 0 };
  }
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  const index = fields(root).indexOf(field);
  if (index < 0) return;
  return { field: index, source: !!root.querySelector("[data-markdown][data-source]") || undefined,
    start: field.selectionStart, end: field.selectionEnd, scroll: field.scrollTop,
    panel: root.querySelector(".ext-scroll")?.scrollTop ?? 0 };
}

export function restorePosition(root: HTMLElement, position: EditorPosition) {
  if (position.richOffset !== undefined) {
    const rich = root.querySelector<HTMLElement>(".markdown-rich:not([hidden])");
    if (!rich) return;
    rich.dataset.restoreOffset = String(position.richOffset);
    rich.focus({ preventScroll: true });
    rich.scrollTop = position.scroll;
    const panel = root.querySelector(".ext-scroll");
    if (panel) panel.scrollTop = position.panel;
    return;
  }
  const field = fields(root)[position.field];
  if (!field || field.closest("[hidden],[inert]")) {
    root.querySelector<HTMLElement>(".markdown-rich:not([hidden])")?.focus({ preventScroll: true });
    return;
  }
  field.focus({ preventScroll: true });
  if (position.start !== null && position.end !== null) field.setSelectionRange(position.start, position.end);
  field.scrollTop = position.scroll;
  const panel = root.querySelector(".ext-scroll");
  if (panel) panel.scrollTop = position.panel;
}

export function useDetach(
  enabled: boolean, panel: boolean, bundle: PluginBundle | null, session: RefObject<PluginSession | null>,
  root: RefObject<HTMLElement | null>, onTransferred: () => void, setError: (message: string) => void,
  drafts: Drafts, openInWindow = false,
) {
  const attempted = useRef(false);
  const busy = useRef(false);
  const lastField = useRef<Element | null>(null);
  const [moving, setMoving] = useState(false);
  const detach = useCallback(async (automatic: boolean, submit = false) => {
    const source = session.current;
    if (!enabled || !source || !bundle || busy.current || !root.current) return;
    busy.current = true;
    const position = automatic || panel ? undefined : capturePosition(root.current, lastField.current);
    const input = root.current.querySelector<HTMLTextAreaElement>(".ext-prompt textarea");
    if (panel && input?.form?.dataset.reading) {
      busy.current = false;
      setError(t("Wait for the files to finish loading."));
      return;
    }
    const sessionId = panel && input?.dataset.sessionId;
    const content = sessionId && drafts.get(sessionId);
    const draft = sessionId && content ? { sessionId, content } : undefined;
    root.current.querySelector<HTMLElement>(":focus")?.blur();
    setMoving(true);
    try {
      if (source.currentView?.privateSession) {
        await detachPrivate(source, bundle, root.current);
        if (source === session.current) onTransferred();
        return;
      }
      const { snapshot, tab } = await source.checkpoint(true);
      if (!tab || snapshot === undefined || source !== session.current) throw new Error(t("This editor has changed."));
      const view = source.currentView;
      if ((submit && !draft) || (draft && (view?.kind !== "chat" || view.sessions?.activeId !== draft.sessionId)))
        throw new Error(t("This editor has changed."));
      const undo = panel && view?.kind === "chat" && view.sessions ? source.undoBatch(view.sessions.activeId) : undefined;
      const moved = await commands.openPluginTab(source.pluginId, source.commandId, bundle.revision,
        JSON.stringify({ snapshot, tab, position, draft, submit, undo } satisfies TransferPayload), automatic && !openInWindow);
      if (moved && source === session.current) {
        onTransferred();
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
      else root.current?.querySelector<HTMLElement>(".ext-form textarea, .ext-form input, .ext-prompt textarea")?.focus();
    });
  }, [enabled, panel, bundle, session, root, onTransferred, setError, drafts, openInWindow]);

  useLayoutEffect(() => {
    if (!enabled) attempted.current = false;
    else if (!attempted.current) {
      attempted.current = true;
      if (!panel && !session.current?.currentView?.privateSession && (openInWindow || bundle?.window_open)) void detach(true);
    }
  }, [enabled, panel, bundle, detach, openInWindow]);
  return { moving, detach, lastField };
}
