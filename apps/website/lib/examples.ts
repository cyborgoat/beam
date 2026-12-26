import { AppWindow, FolderSearch, LayoutGrid, ListFilter, Star } from "lucide-react";

export const examples = [
  {
    id: "launch",
    icon: AppWindow,
    title: "Find apps, files and commands",
    description: "Type “note” to find a notes app, a plugin command and a Markdown file. Use the arrow keys to choose one and Enter to open it.",
    alt: "A search for “note” moves between Notes, a plugin and Notes for launch.md.",
  },
  {
    id: "files",
    icon: FolderSearch,
    title: "Narrow a search to PDFs",
    description: "Start with part of the filename. Add “ext:pdf” to filter the results, then press Shift+Space to preview a match.",
    alt: "Typing “brief ext:pdf” narrows four matches to two PDFs.",
  },
  {
    id: "actions",
    icon: ListFilter,
    title: "Copy a file path",
    description: "Select a file and open Actions with ⌘K on Mac or Ctrl+K on Windows. Type “copy” and choose Copy Path.",
    alt: "The Actions menu filters to Copy Path and Copy Name. Beam copies the path to the project brief.",
  },
  {
    id: "favorites",
    icon: Star,
    title: "Pin a saved command",
    description: "Find a link saved by a plugin and choose Pin to Favorites in Actions. It’s there the next time you open Beam with an empty search field.",
    alt: "The saved Trail guide link appears at the top of Favorites after it’s pinned.",
  },
  {
    id: "widgets",
    icon: LayoutGrid,
    title: "Keep tasks on your desktop",
    description: "Open Settings → Widgets and expand a plugin to show its widget. Check off a task, then pin the widget above other windows on this desktop.",
    alt: "One task is checked off in the Today widget. The count drops from four to three and the pin turns on.",
  },
];
