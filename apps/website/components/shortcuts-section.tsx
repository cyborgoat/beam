"use client";

import { useState, useSyncExternalStore } from "react";

type ShortcutPlatform = "macOS" | "Windows";

interface ShortcutRow {
  action: string;
  detail: string;
  mac: string[];
  win: string[];
}

const shortcuts: ShortcutRow[] = [
  {
    action: "Show or hide Beam",
    detail: "Open the launcher on the same display as the focused window",
    mac: ["⌥", "Space"],
    win: ["Alt", "Space"],
  },
  {
    action: "Move between results",
    detail: "Step through grouped matches without leaving the input",
    mac: ["↑", "↓"],
    win: ["↑", "↓"],
  },
  {
    action: "Open selected result",
    detail: "Launch apps, open files, or run a web search",
    mac: ["↵"],
    win: ["↵"],
  },
  {
    action: "Preview a file",
    detail: "Check a PDF, image or text file before opening it",
    mac: ["⇧", "Space"],
    win: ["Shift", "Space"],
  },
  {
    action: "Search web or open URL",
    detail: "Google the query or open a typed hostname directly",
    mac: ["⌘", "↵"],
    win: ["Ctrl", "↵"],
  },
  {
    action: "Open searchable Actions",
    detail: "Filter all actions for the selected item by typing",
    mac: ["⌘", "K"],
    win: ["Ctrl", "K"],
  },
  {
    action: "Open in Terminal",
    detail: "Start your preferred terminal in the folder or file directory",
    mac: ["⇧", "⌘", "T"],
    win: ["Ctrl", "Shift", "T"],
  },
  {
    action: "Reveal in Finder / Explorer",
    detail: "Highlight the selected item in its parent folder",
    mac: ["⇧", "⌘", "R"],
    win: ["Ctrl", "Shift", "R"],
  },
  {
    action: "Copy full path",
    detail: "Copy the selected file or folder’s path to the clipboard",
    mac: ["⇧", "⌘", "C"],
    win: ["Ctrl", "Shift", "C"],
  },
  {
    action: "Ask Beam AI",
    detail: "Type a question in the launcher and review it in chat before sending",
    mac: ["Tab"],
    win: ["Tab"],
  },
  {
    action: "Quick AI in a plugin",
    detail: "Open the chat panel in a supported plugin",
    mac: ["⌘", "J"],
    win: ["Ctrl", "J"],
  },
  {
    action: "Go back",
    detail: "Leave a plugin search, command prompt or Actions when the field is empty",
    mac: ["⌫"],
    win: ["Backspace"],
  },
  {
    action: "Dismiss or hide",
    detail: "Close Actions, clear the query, or hide Beam",
    mac: ["Esc"],
    win: ["Esc"],
  },
];

function detectShortcutPlatform(): ShortcutPlatform {
  if (/^Win/.test(navigator.platform) || /Windows NT/.test(navigator.userAgent)) {
    return "Windows";
  }
  return "macOS";
}

const subscribe = () => () => {};
const serverPlatform = (): ShortcutPlatform => "macOS";

export function ShortcutsSection({ compact = false }: { compact?: boolean } = {}) {
  const detected = useSyncExternalStore(subscribe, detectShortcutPlatform, serverPlatform);
  const [override, setOverride] = useState<ShortcutPlatform | null>(null);
  const platform = override ?? detected;

  return (
    <div className="shortcuts-layout">
      <div className="shortcuts-header">
        {!compact && <div>
          <h2 id="shortcuts-title" className="section-title">Beam keyboard shortcuts</h2>
          <p className="mt-2 max-w-[46ch] text-muted-foreground">
            Open Beam with Option+Space on macOS or Alt+Space on Windows. You can change the shortcuts in{" "}
            <span className="font-medium text-foreground">Settings → General → Hotkeys</span>.
          </p>
        </div>}
        <div className="platform-toggle" role="group" aria-label="Shortcut platform">
          {(["macOS", "Windows"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={platform === option}
              className="platform-toggle-button"
              onClick={() => setOverride(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <dl className="shortcuts-grid">
        {shortcuts.map((row) => {
          const keys = platform === "macOS" ? row.mac : row.win;
          return (
            <div key={row.action} className="shortcut-row">
              <dt className="shortcut-meta">
                <span className="shortcut-action">{row.action}</span>
                <span className="shortcut-detail">{row.detail}</span>
              </dt>
              <dd className="shortcut-keys">
                {keys.map((key, idx) => (
                  <kbd key={`${row.action}-${key}-${idx}`} className="kbd-key">
                    {key}
                  </kbd>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
