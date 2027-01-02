import type { RefObject } from "react";
import type { PluginSession } from "./runtime";

type BackState = {
  overlay?: boolean;
  selected?: boolean;
  query?: string;
  presentation?: "inline" | "picker" | "tab" | "settings";
  canGoBack?: boolean;
  dirty?: boolean;
};

// One gesture affects only the topmost layer. Only nested views handle pop.
export function backStep(state: BackState) {
  if (state.overlay) return "dismiss";
  if (state.selected) return "deselect";
  if (state.query) return "clear";
  if (state.presentation === "tab" && !state.canGoBack) return "stay";
  if (state.dirty) return "confirm";
  return state.canGoBack ? "pop" : "exit";
}

// The launcher may have switched sessions or received another edit during removal.
export async function discardAndExit(ref: RefObject<PluginSession | null>, exit: () => void) {
  const session = ref.current;
  if (!session) return;
  const check = await session.discardRecovery();
  if (session !== ref.current) return;
  check?.();
  if (session.currentView?.privateSession === "draft") session.terminate();
  exit();
}

export function selectedRow(rows: readonly { id: string }[], selection?: { id: string; index: number },
  preview?: string, documents?: Record<string, string | null>) {
  const id = selection?.id ?? preview;
  const target = documents && id && Object.hasOwn(documents, id) ? documents[id] : id;
  const index = rows.findIndex(row => row.id === target);
  return index < 0 ? Math.min(selection?.index ?? 0, rows.length - 1) : index;
}

export function rowDirection({ key, ctrlKey }: Pick<KeyboardEvent, "key" | "ctrlKey">) {
  return key === "ArrowDown" || (ctrlKey && key === "n") ? 1
    : key === "ArrowUp" || (ctrlKey && key === "p") ? -1 : 0;
}

export function moveSelection(index: number, count: number, direction: number, columns = 1) {
  if (!count) return -1;
  const column = index % columns;
  const next = index + direction * columns;
  if (next < 0) return column + Math.floor((count - 1 - column) / columns) * columns;
  return next >= count ? column : next;
}

export function canMoveFolderTo(path: string, parent: string) {
  const from = path.replaceAll("\\", "/");
  const to = parent.replaceAll("\\", "/");
  return !!from && to !== from.slice(0, Math.max(0, from.lastIndexOf("/"))) &&
    to !== from && !to.startsWith(from + "/");
}

export function ownsEscape(target: EventTarget | null) {
  return target instanceof Element && !!target.closest(
    ".ui-dialog, .ext-chat-popover, .ext-tools-trigger[aria-expanded=true], .icon-picker:has([aria-expanded=true]), .ui-select-content, .ui-select-trigger[aria-expanded=true], [role=menu]",
  );
}
