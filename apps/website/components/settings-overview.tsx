import { BeamAIIcon } from "./beam-ai-icon";
import { Puzzle, FolderTree, Palette, Settings2, LayoutGrid } from "lucide-react";

const sections = [
  {
    icon: Puzzle,
    title: "Plugins",
    summary: "Install plugins and customize their commands.",
    items: [
      "Browse the Registry or install a .beam-plugin file",
      "Review permissions before installing or updating",
      "Give commands aliases and control access to live searches",
    ],
  },
  {
    icon: LayoutGrid,
    title: "Widgets",
    summary: "Manage desktop widgets from all your plugins.",
    items: [
      "Expand a plugin to see its available widgets",
      "Choose a size, reset the position or pin a widget above apps",
      "Use Hide All and Show All to put widgets away temporarily",
    ],
  },
  {
    icon: Settings2,
    title: "General",
    summary: "Set shortcuts, startup behavior and search history preferences.",
    items: [
      "Record a shortcut to open Beam or run an action",
      "Open at login quietly in the menu bar or system tray",
      "Choose your preferred terminal for opening folders",
      "Pause learning or clear your local search history",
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
      "See search folders and automatic app locations in one list",
      "Toggle preset file categories or add custom extensions like .sketch and .blend",
      "Add, edit or remove folders, or restore the defaults",
    ],
  },
  {
    icon: BeamAIIcon,
    title: "Beam AI",
    summary: "Connect a model and manage chat access.",
    items: [
      "Test a connection to a local or hosted model",
      "Manage signed-in sites under Web Pages",
      "Turn on agent tool calls and choose which plugins to include",
      "Revoke access to a plugin or clear local chat history",
    ],
  },
];

export function SettingsOverview() {
  return (
    <div>
      <div className="settings-header">
        <h2 id="settings-title" className="section-title">Settings you can search</h2>
        <p className="mt-2 max-w-[52ch] text-muted-foreground">
          Type <code>beam settings</code> to search the sidebar. Already know what you need? Type <code>search scope</code> or <code>plugin updates</code> in the launcher to go straight there.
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
