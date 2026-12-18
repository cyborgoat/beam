import { Puzzle, FolderTree, Palette, Settings2 } from "lucide-react";

const sections = [
  {
    icon: Puzzle,
    title: "Plugins",
    summary: "Install plugins and customize their commands.",
    items: [
      "Browse a registry or install a .beam-plugin file",
      "Edit aliases, change preferences and manage installed plugins",
    ],
  },
  {
    icon: Settings2,
    title: "General",
    summary: "Choose how Beam starts and ranks results.",
    items: [
      "Record a shortcut to open Beam or run an action",
      "Open at login quietly in the menu bar or system tray",
      "Choose your preferred terminal for opening folders",
      "Reorder result groups, pause learning or clear search history",
    ],
  },
  {
    icon: Palette,
    title: "Appearance",
    summary: "Adjust the launcher’s theme and transparency.",
    items: [
      "Use the light or dark theme, or follow your system setting",
      "Preview changes as you adjust the opacity slider",
    ],
  },
  {
    icon: FolderTree,
    title: "Search Scope",
    summary: "Choose which folders and file types to search.",
    items: [
      "Live index overview showing watched folders, app count, and file count",
      "Toggle preset file categories or add custom extensions like .sketch and .blend",
      "Add folders, search all file types or restore the default scope",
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
          <span className="font-mono text-xs text-foreground">beam settings</span> in the launcher. Search the sidebar for the option you need.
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
