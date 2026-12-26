import type { Translator } from "./i18n";
import { AppWindow, FolderSearch, LayoutGrid, ListFilter, Star } from "lucide-react";

export const getExamples = (t: Translator) => [
  {
    id: "launch",
    icon: AppWindow,
    title: t("Find apps, files and commands"),
    description: t("Type “note” to find a notes app, a plugin command and a Markdown file. Use the arrow keys to choose one and Enter to open it."),
    alt: t("A search for “note” moves between Notes, a plugin and Notes for launch.md."),
  },
  {
    id: "files",
    icon: FolderSearch,
    title: t("Narrow a search to PDFs"),
    description: t("Start with part of the filename. Add “ext:pdf” to filter the results, then press Shift+Space to preview a match."),
    alt: t("Typing “brief ext:pdf” narrows four matches to two PDFs."),
  },
  {
    id: "actions",
    icon: ListFilter,
    title: t("Copy a file path"),
    description: t("Select a file and open Actions with ⌘K on Mac or Ctrl+K on Windows. Type “copy” and choose Copy Path."),
    alt: t("The Actions menu filters to Copy Path and Copy Name. Beam copies the path to the project brief."),
  },
  {
    id: "favorites",
    icon: Star,
    title: t("Pin a saved command"),
    description: t("Find a link saved by a plugin and choose Pin to Favorites in Actions. It’s there the next time you open Beam with an empty search field."),
    alt: t("The saved Trail guide link appears at the top of Favorites after it’s pinned."),
  },
  {
    id: "widgets",
    icon: LayoutGrid,
    title: t("Keep tasks on your desktop"),
    description: t("Open Settings → Widgets and expand a plugin to show its widget. Check off a task, then pin the widget above other windows on this desktop."),
    alt: t("One task is checked off in the Today widget. The count drops from four to three and the pin turns on."),
  },
];
