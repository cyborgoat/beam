import type { Appearance, LauncherHotkey, SearchFilters } from "./bindings";

const terminalKeywords = ["default terminal", "open in terminal", "Apple Terminal", "Windows Terminal", "Command Prompt", "Alacritty", "Warp"];

export const rankingOptions = [
  { key: "learn_from_opens", label: "Learn from opened items", hint: "Favor apps, folders and files you open often or recently in Beam." },
  { key: "remember_queries", label: "Remember search preferences", hint: "Favor the item you usually choose for the same search." },
] as const;
const rankingKeywords = ["Search Ranking", "search results", "Clear search history", "privacy", ...rankingOptions.map(option => option.label)];

export type FilterKey = Exclude<keyof SearchFilters, "custom_extensions" | "search_all_files">;

const themes: { value: Appearance; label: string; description: string }[] = [
  { value: "dark", label: "Dark", description: "White on black." },
  { value: "light", label: "Light", description: "Black on white." },
  { value: "system", label: "System", description: "Follow your operating system." },
];

export function matchesSearch(query: string, ...terms: string[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return terms.some((term) => term.toLowerCase().includes(q));
}

export function searchSettings(query: string, mac: boolean) {
  const folderKeywords = [
    "search folders", "watched folders", "add folder", "edit folder", "remove folder", "reset to defaults",
    "reset defaults", "path", "browse", "pictures", "music", "videos", "desktop", "documents", "downloads", "applications", "automatic",
    ...(mac ? ["movies"] : ["roaming", "appdata"]),
  ];

  const filterOptions: { key: FilterKey; label: string; hint: string; fileExtension?: boolean }[] = [
    { key: "applications", label: "Applications", hint: mac ? "macOS apps" : "Start Menu apps" },
    { key: "folders", label: "Folders", hint: "Directories in scope" },
    { key: "documents", label: "Documents", hint: "PDF, Office, Pages, CSV", fileExtension: true },
    { key: "text", label: "Text & Code", hint: "TXT, Markdown, source files", fileExtension: true },
    { key: "images", label: "Images", hint: "PNG, JPG, SVG, WebP, HEIC", fileExtension: true },
    { key: "audio", label: "Audio", hint: "Voice, MP3, WAV, M4A, FLAC", fileExtension: true },
    { key: "videos", label: "Videos", hint: "MP4, MOV, MKV, WebM, AVI", fileExtension: true },
    { key: "archives", label: "Archives", hint: "ZIP, TAR, DMG, 7Z, ISO", fileExtension: true },
  ];

  const launcherHotkeyItems: { key: LauncherHotkey; title: string; keywords: string[] }[] = [
    { key: "search_web", title: "Search the web", keywords: ["browser", "google", "url"] },
    { key: "actions", title: "Show Actions panel", keywords: ["actions", "command"] },
    {
      key: "reveal",
      title: mac ? "Reveal in Finder" : "Reveal in File Explorer",
      keywords: mac ? ["finder", "reveal"] : ["explorer", "reveal"],
    },
    { key: "copy_path", title: "Copy path", keywords: ["clipboard", "path"] },
    {
      key: "open_in_terminal",
      title: "Open in Terminal",
      keywords: ["terminal", "shell"],
    },
  ];

  const general = (...terms: string[]) => matchesSearch(query, "General", ...terms);
  const hotkeys = (...terms: string[]) => general("Hotkeys", "Reset Hotkeys", "Shortcuts", ...terms);
  const showOpenBeam = hotkeys("global", "open beam", "summon", "launcher shortcut");
  const visibleLauncherHotkeys = launcherHotkeyItems.filter(({ title, keywords }) =>
    hotkeys(title, ...keywords, "launcher"),
  );
  const showHotkeys = showOpenBeam || visibleLauncherHotkeys.length > 0;
  const showRanking = general(...rankingKeywords);
  const showOpenAtLogin = general("Startup", "open at login", "launch at login", "autostart", "login", "start at login");
  const showTerminal = general("Startup", ...terminalKeywords);
  const showStartup = showOpenAtLogin || showTerminal;
  const showReset = general("reset beam", "reset settings", "factory reset", "erase all data", "delete all data", "start over");
  const showTutorial = general("Help", "tutorial", "first-run", "guide", "walkthrough", "show tutorial");

  const visibleThemes = themes.filter(({ label, description }) =>
    matchesSearch(query, "Appearance", "Theme", label, description),
  );
  const showOpacity = matchesSearch(query, "Appearance", "transparency", "translucent", "launcher opacity", "glass");

  const scope = (...terms: string[]) => matchesSearch(query, "Search Scope", ...terms);
  const showOverview = scope("index", "indexing", "refresh", "overview", "watched folders", "apps", "files", "status");
  const visibleFilters = filterOptions.filter(({ label, hint }) =>
    scope(label, hint, "result types", "file types", "filters"),
  );
  const showCustomExt = scope("custom file extensions", "sketch", "blend", "custom file types");
  const showAllFiles = scope("search all file types", "all files", "every extension", "noise");
  const showFolders = scope(...folderKeywords);
  const showResultTypes = visibleFilters.length > 0 || showCustomExt || showAllFiles;

  const sections = {
    hotkeys: showHotkeys || showRanking || showStartup || showTutorial || showReset,
    appearance: visibleThemes.length > 0 || showOpacity,
    indexing: showOverview || showResultTypes || showFolders,
    browse_plugins: matchesSearch(query, "browse plugins", "catalog", "registry", "package", "install from file",
      "install plugin", "marketplace", "add plugin", "check for updates", "update all"),
    widgets: matchesSearch(query, "desktop widgets", "always on top", "pin", "hide all", "show all", "reset position", "widget size"),
    about: matchesSearch(query, "about beam", "version", "check for updates", "github", "x21labs", "cyborgoat", "credits"),
  };

  return {
    sections, launcherHotkeyItems, showOpenBeam, visibleLauncherHotkeys, showHotkeys, showRanking,
    showOpenAtLogin, showTerminal, showStartup, showTutorial, showReset, visibleThemes, showOpacity,
    indexing: { showOverview, visibleFilters, showCustomExt, showAllFiles, showFolders, showResultTypes },
  };
}
