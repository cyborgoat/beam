import { Puzzle, FolderTree, Palette, Settings2 } from "lucide-react";

const sections = [
  {
    icon: Puzzle,
    title: "Plugins",
    summary: "Customize built-ins and add new commands.",
    items: [
      "Preview Calculator formatting and create Quicklinks from templates",
      "Browse a registry or install a .beam-plugin file",
      "Edit aliases, change preferences and manage installed plugins",
    ],
  },
  {
    icon: Settings2,
    title: "General",
    summary: "Hotkeys, startup behavior, terminal handoff, and updates.",
    items: [
      "Click-to-record global shortcut and customizable launcher action hotkeys",
      "Open at login quietly in the menu bar or system tray",
      "Default terminal picker: Apple Terminal, Windows Terminal, Command Prompt, Alacritty, or Warp",
      "Replay the interactive first-run tutorial or check GitHub Releases for updates",
    ],
  },
  {
    icon: Palette,
    title: "Appearance",
    summary: "Match your desktop with calm, legible glass surfaces.",
    items: [
      "Dark, Light, and System themes with live search-bar previews",
      "Launcher opacity slider for the translucent frosted-glass shell",
      "Consistent Geist typography and native app or file-opener artwork",
    ],
  },
  {
    icon: FolderTree,
    title: "Search Scope",
    summary: "Full control over what Beam indexes and how fast it stays.",
    items: [
      "Live index overview showing watched folders, app count, and file count",
      "Toggle preset file categories or add custom extensions like .sketch and .blend",
      "Enable Search all file types, add/remove folders, or reset to defaults",
    ],
  },
];

export function SettingsOverview() {
  return (
    <div>
      <div className="settings-header">
        <h2 id="settings-title" className="section-title">Searchable Settings</h2>
        <p className="mt-2 max-w-[52ch] text-muted-foreground">
          Open <span className="font-medium text-foreground">Settings…</span> from the menu bar, system tray, or by typing{" "}
          <span className="font-mono text-xs text-foreground">settings</span> right in Beam. Filter any option from the compact sidebar.
        </p>
      </div>
      <div className="settings-grid">
        {sections.map(({ icon: Icon, title, summary, items }) => (
          <div key={title} className="settings-card">
            <div className="settings-card-head">
              <span className="highlight-icon" aria-hidden="true">
                <Icon size={17} />
              </span>
              <div>
                <h3>{title}</h3>
                <p className="settings-card-summary">{summary}</p>
              </div>
            </div>
            <ul className="settings-list">
              {items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
