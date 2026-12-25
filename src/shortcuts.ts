export const mac = /Mac/.test(navigator.platform);
export const previewShortcut = "shift+Space";

export function actionKeys(action: { keybinding?: string; shortcut?: string[] }) {
  return action.keybinding ? formatShortcutParts(action.keybinding) : action.shortcut;
}

export function formatShortcutParts(shortcut: string): string[] {
  const labels: Record<string, string> = {
    mod: mac ? "⌘" : "Ctrl",
    control: mac ? "⌃" : "Ctrl",
    alt: mac ? "⌥" : "Alt",
    shift: mac ? "⇧" : "Shift",
    super: mac ? "⌘" : "Win",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    Enter: "↵",
    NumpadEnter: "↵",
    Escape: "Esc",
    Backspace: mac ? "⌫" : "Backspace",
    Delete: mac ? "⌦" : "Delete",
    Tab: "⇥",
    Space: "Space",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
  };
  return shortcut
    .split("+")
    .filter(Boolean)
    .map((part) => labels[part] ?? labels[part.toLowerCase()] ?? part.replace(/^(Key|Digit)(?=.$)/, ""));
}

export function formatShortcut(shortcut: string): string {
  return formatShortcutParts(shortcut).join(mac ? " " : " + ");
}

// Deleting the last character must not also leave the current mode on key repeat.
export function isEmptyBackspace(
  event: Pick<KeyboardEvent, "key" | "repeat" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  value: string,
): boolean {
  return event.key === "Backspace" && value === "" && !event.repeat &&
    !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
}

// Search fields double as list focus. Let native editing win over item actions.
export function canRunActionShortcut(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  filter: Pick<HTMLInputElement, "value" | "selectionStart" | "selectionEnd"> | null,
): boolean {
  const { key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
  if (filter?.value && (key === "Backspace" || key === "Delete")) return false;
  if (!ctrlKey && !metaKey && !altKey) {
    return !mac && !shiftKey && (code === "Delete" || code === "F2");
  }
  const primary = mac ? metaKey && !ctrlKey : ctrlKey && !metaKey;
  if (!primary || altKey) return true;
  if (!shiftKey && code === "KeyC") {
    return filter?.selectionStart === filter?.selectionEnd && !window.getSelection()?.toString();
  }
  return !filter || !(shiftKey ? /^[vz]$/i.test(key) : /^[acvxyz]$/i.test(key));
}

type ActionKey = Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "code" | "key" |
  "repeat" | "preventDefault" | "stopPropagation">;

export function runBoundAction(event: ActionKey, actions: readonly { keybinding?: string; run: () => void }[]) {
  const action = actions.find(({ keybinding }) => matchesShortcut(event, keybinding));
  if (!action) return false;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) action.run();
  return true;
}

export function matchesShortcut(
  event: {
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
    code: string;
    key?: string;
  },
  shortcut?: string | null,
): boolean {
  if (!shortcut) return false;
  const parts = shortcut.split("+").filter(Boolean);
  if (parts.length === 0) return false;
  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let code = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod") {
      if (mac) meta = true;
      else ctrl = true;
    } else if (lower === "control" || lower === "ctrl") ctrl = true;
    else if (lower === "alt" || lower === "option") alt = true;
    else if (lower === "shift") shift = true;
    else if (lower === "super" || lower === "meta" || lower === "command" || lower === "cmd") meta = true;
    else code = part;
  }
  if (event.ctrlKey !== ctrl || event.altKey !== alt || event.shiftKey !== shift || event.metaKey !== meta) {
    return false;
  }
  if (event.code === code) return true;
  if (code === "Enter" && (event.code === "NumpadEnter" || event.key === "Enter")) return true;
  if (code === "Escape" && event.key === "Escape") return true;
  return false;
}
