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
