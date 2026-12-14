import { ExtensionIcon } from "./ExtensionIcon";
import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDown, ArrowUp, ArrowUpRight, Check, CircleAlert, Copy,
  CornerDownLeft, FileText, FolderOpen, FolderPlus, Globe,
  LoaderCircle, Settings, SlidersHorizontal, Terminal, X,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  commands,
  type CommandRow,
  type FileCategory,
  type ItemAction,
  type LauncherShortcuts,
  type Preferences,
  type SearchItem,
  type SearchScope,
} from "./bindings";
import { errorMessage, formatShortcut, formatShortcutParts, mac, matchesShortcut } from "./preferences-client";
import { initialIndexStatus } from "./search-client";
import { Tutorial } from "./Tutorial";

const native = isTauri();
const scopeLabels: Record<SearchScope, string> = {
  all: "All",
  apps: "Apps",
  files: "Files",
  images: "Images",
  audio: "Audio",
  videos: "Videos",
};

const categoryLabels: Record<FileCategory, string> = {
  app: "Applications",
  folder: "Folders",
  document: "Documents",
  text: "Text & Code",
  image: "Images",
  audio: "Audio",
  video: "Videos",
  archive: "Archives",
  other: "Other Files",
};
const categoryShortLabels: Record<FileCategory, string> = {
  app: "App",
  folder: "Folder",
  document: "Document",
  text: "Text",
  image: "Image",
  audio: "Audio",
  video: "Video",
  archive: "Archive",
  other: "File",
};
type Row = SearchItem | CommandRow;
const emptyItems: SearchItem[] = [];
const emptyCommands: CommandRow[] = [];
const revealLabel = mac ? "Reveal in Finder" : "Reveal in File Explorer";
let querySequence = Number(sessionStorage.getItem("beam.searchSequence")) || 0;

function rowId(item: Row) {
  return "path" in item ? item.path : item.id;
}

function isWebSearchItem(item?: Row) {
  return item && "kind" in item && item.kind === "web";
}

function canOpenInTerminal(item: Row) {
  return "path" in item && item.category !== "app";
}

interface ResultGroup {
  key: string;
  label: string;
  items: Row[];
}

interface LauncherAction {
  id: string;
  label: string;
  group: number;
  shortcut?: string[];
  icon: typeof ArrowUpRight;
  run: () => void;
}

function groupResults(items: SearchItem[], rows: CommandRow[]): ResultGroup[] {
  const result: ResultGroup[] = [];
  for (const row of rows) {
    if (row.kind === "web") continue;
    let group = result.find((entry) => entry.key === row.extension);
    if (!group) {
      group = { key: row.extension, label: row.group, items: [] };
      result.push(group);
    }
    group.items.push(row);
  }
  const map = new Map<FileCategory, ResultGroup>();
  for (const item of items) {
    let group = map.get(item.category);
    if (!group) {
      group = { key: item.category, label: categoryLabels[item.category], items: [] };
      map.set(item.category, group);
    }
    group.items.push(item);
  }
  result.push(...map.values());
  return result;
}

function location(path: string): string {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (separator < 0) return path;
  const atRoot = separator === 0 || (separator === 2 && path[1] === ":");
  return path.slice(0, atRoot ? separator + 1 : separator);
}

function ResultIcon({ item, revision }: { item: Row; revision: number }) {
  const [image, setImage] = useState<{ source: string; loaded: boolean }>();
  if ("kind" in item) {
    if (item.extension !== "core") return item.icon ? <ExtensionIcon icon={item.icon} /> : <span aria-hidden="true" />;
    const Glyph = item.kind === "web" ? Globe : Settings;
    return (
      <span className="result-icon result-icon-glyph" aria-hidden="true">
        <Glyph size={16} />
      </span>
    );
  }
  const source = native
    ? `${convertFileSrc("icon", "beam-icon")}?path=${encodeURIComponent(item.path)}&revision=${revision}`
    : "";
  const failed = !source || (image?.source === source && !image.loaded);
  return (
    <span className="result-icon" aria-hidden="true">
      {failed ? "?" : (
        <img key={source} src={source} alt="" loading="lazy" decoding="async"
          onLoad={() => setImage({ source, loaded: true })}
          onError={() => setImage({ source, loaded: false })}
          className={image?.source === source ? undefined : "pending"} />
      )}
    </span>
  );
}

export function App({
  shortcut,
  launcherShortcuts,
  tutorialCompleted,
  preferencesReady,
  onPreferencesChange,
}: {
  shortcut: string | null;
  launcherShortcuts: LauncherShortcuts;
  tutorialCompleted: boolean;
  preferencesReady: boolean;
  onPreferencesChange: (settings: Preferences) => void;
}) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [index, setIndex] = useState(initialIndexStatus);
  const [revision, setRevision] = useState(0);
  const [iconRevision, setIconRevision] = useState(0);
  const [response, setResponse] = useState<{ key: string; items: SearchItem[]; commands: CommandRow[] }>();
  const [prompt, setPrompt] = useState<{ row: CommandRow; label: string; action: string }>();
  const [argument, setArgument] = useState("");
  const [selection, setSelection] = useState<string | null>(null);
  const [actionRowId, setActionRowId] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("");
  const [actionIndex, setActionIndex] = useState(0);
  const [webStuck, setWebStuck] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");

  const launcher = useRef<HTMLElement>(null);
  const resultsListRef = useRef<HTMLUListElement>(null);
  const actionPanelRef = useRef<HTMLDivElement>(null);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const actionInputRef = useRef<HTMLInputElement>(null);
  const actionPending = useRef(false);
  const readySignaled = useRef(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const showTutorial = !tutorialCompleted;

  const activeScope = index.available_scopes.includes(scope) ? scope : "all";

  useEffect(() => {
    if (activeScope !== scope) {
      setScope("all");
    }
  }, [activeScope, scope]);

  const searchTerm = query.trim();
  const hasQuery = searchTerm.length > 0;
  const searchKey = activeScope + ":" + searchTerm;
  const rawItems = hasQuery && response ? response.items : emptyItems;
  const rows = hasQuery && response ? response.commands : emptyCommands;
  const groups = useMemo(() => groupResults(rawItems, rows), [rawItems, rows]);
  const webItem = rows.find((row) => row.kind === "web");
  const orderedItems = useMemo(() => {
    const local = groups.flatMap((group) => group.items);
    return webItem ? [...local, webItem] : local;
  }, [groups, webItem]);

  const selectedPosition = Math.max(0, orderedItems.findIndex((item) => rowId(item) === selection));
  const selected = orderedItems[selectedPosition];
  const actionItem = actionRowId === null ? undefined : orderedItems.find((item) => rowId(item) === actionRowId);
  const awaitingResults = native && hasQuery && response?.key !== searchKey;
  const selectedId = selected && rowId(selected);
  const openLabel = selected && "actions" in selected ? selected.actions[0]?.label : "Open";

  function showToast(message: string) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 1600);
  }

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    if (!native) return;

    let active = true;
    let statusRequest = 0;
    function reportError(reason: unknown) {
      if (active) setError(errorMessage(reason));
    }

    function update() {
      const request = ++statusRequest;
      commands.indexStatus().then((status) => {
        if (!active || request !== statusRequest) return;
        setIndex(status);
        setRevision((value) => value + 1);
      }).catch(reportError);
    }

    const onExtensions = listen("beam://extensions-changed", () => {
      if (active) setRevision((value) => value + 1);
    }).catch(reportError);
    const onIndex = listen("launcher://index-updated", update).then((stop) => {
      if (active) update();
      return stop;
    }).catch(reportError);
    const onSummon = listen("launcher://summoned", () => {
      if (!active) return;
      setActionRowId(null);
      setIconRevision((value) => value + 1);
      update();
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.select();
      });
    }).catch(reportError);
    return () => {
      active = false;
      void onExtensions.then((stop) => stop?.(), reportError);
      void onIndex.then((stop) => stop?.(), reportError);
      void onSummon.then((stop) => stop?.(), reportError);
    };
  }, []);

  useEffect(() => {
    const element = launcher.current;
    if (!native || !element) return;

    let active = true;
    let height = 0;
    let resize = Promise.resolve();
    const observer = new ResizeObserver(() => {
      const nextHeight = Math.ceil(element.getBoundingClientRect().height);
      if (height === nextHeight) return;
      height = nextHeight;
      resize = resize.then(async () => {
        if (active && height === nextHeight) await commands.resizeLauncher(nextHeight);
      }).catch((reason: unknown) => {
        if (active) setError(errorMessage(reason));
      });
    });
    observer.observe(element, { box: "border-box" });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!native || !searchTerm) return;

    let active = true;
    const id = ++querySequence;
    sessionStorage.setItem("beam.searchSequence", String(id));

    commands.searchQuery(searchTerm, activeScope, id).then((result) => {
      if (active && result.indexed.query_id === id) {
        setResponse({ key: searchKey, items: result.indexed.items, commands: result.commands });
      }
    }).catch((reason: unknown) => {
      if (active) {
        setResponse({ key: searchKey, items: [], commands: [] });
        setSelection(null);
        setError(errorMessage(reason));
      }
    });

    return () => { active = false; };
  }, [searchTerm, activeScope, revision, searchKey]);

  useEffect(() => {
    input.current?.focus();
  }, [showTutorial]);

  useEffect(() => {
    if (!native || !preferencesReady || readySignaled.current) return;
    readySignaled.current = true;
    const initialHeight = Math.ceil(launcher.current?.getBoundingClientRect().height ?? 0);
    void (async () => {
      if (initialHeight > 0) {
        await commands.resizeLauncher(initialHeight).catch(() => {});
      }
      await commands.launcherReady();
    })();
  }, [preferencesReady]);

  useEffect(() => {
    if (!selected || isWebSearchItem(selected)) return;
    document.getElementById("beam-option-" + selectedPosition)?.scrollIntoView({ block: "nearest" });
  }, [selectedId, selectedPosition]);

  function syncWebSticky() {
    const list = resultsListRef.current;
    if (!list) {
      setWebStuck(false);
      return;
    }
    const stuck = list.scrollHeight - list.scrollTop - list.clientHeight > 2;
    setWebStuck(stuck);
  }

  useLayoutEffect(() => {
    syncWebSticky();
  }, [orderedItems.length, searchKey, actionItem]);

  useEffect(() => {
    if (actionRowId === null) return;
    if (!actionItem) {
      setActionRowId(null);
      input.current?.focus();
      return;
    }
    const frame = requestAnimationFrame(() => actionInputRef.current?.focus());
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (
        actionPanelRef.current
        && target
        && !actionPanelRef.current.contains(target)
        && !actionsTriggerRef.current?.contains(target)
      ) {
        closeMenu();
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [actionRowId, actionItem]);

  function changeQuery(value: string) {
    setQuery(value);
    const trimmed = value.trim();
    if (trimmed === searchTerm) return;
    setSelection(null);
    if (!trimmed) setResponse(undefined);
    setActionRowId(null);
    setError("");
  }

  function changeScope(value: SearchScope) {
    setScope(value);
    setSelection(null);
    setActionRowId(null);
    setError("");
    input.current?.focus();
  }

  function openFolders() {
    setError("");
    setActionRowId(null);
    if (native) {
      void commands.openPreferences("indexing").catch((reason: unknown) => setError(errorMessage(reason)));
    }
  }

  function openMenu() {
    if (!selected || awaitingResults) return;
    setActionRowId(rowId(selected));
    setActionFilter("");
    setActionIndex(0);
  }

  function closeMenu() {
    setActionRowId(null);
    input.current?.focus();
  }

  function selectItem(id: string) {
    setSelection(id);
    if (actionItem) closeMenu();
  }

  async function runCommand(row: CommandRow | { id: string; version: number }, action: string, value?: string) {
    if (actionPending.current) return;
    actionPending.current = true;
    closeMenu();
    setError("");
    try {
      const outcome = await commands.runCommand({
        id: row.id, version: row.version, action, query: searchTerm, scope: activeScope, argument: value,
      });
      if (outcome.kind === "prompt" && "name" in row) {
        if (input.current?.value.trim() !== searchTerm) return;
        setArgument("");
        setPrompt({ row, label: outcome.value, action });
      } else if (outcome.kind === "copy") {
        await navigator.clipboard.writeText(outcome.value.text);
        if (outcome.value.hide) await commands.hideWindow();
        else showToast("Copied");
      } else {
        setPrompt(undefined);
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      actionPending.current = false;
    }
  }

  function searchWeb() {
    return runCommand({ id: "beam.core/web", version: 0 }, "run");
  }

  async function execute(action: ItemAction, item = selected) {
    if (!item || actionPending.current || awaitingResults) return;
    if ("actions" in item) {
      if (action === "open" && item.actions.length) await runCommand(item, item.actions[0].id);
      return;
    }
    actionPending.current = true;
    closeMenu();
    setError("");
    try {
      await commands.executeAction(item.path, action);
      setRevision((value) => value + 1);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      actionPending.current = false;
    }
  }

  async function copyText(text: string, label: string) {
    closeMenu();
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  const allActions: LauncherAction[] = useMemo(() => {
    if (!actionItem) return [];
    const searchScopeAction: LauncherAction = {
      id: "scope",
      label: "Search Scope…",
      group: 2,
      icon: SlidersHorizontal,
      run: openFolders,
    };
    if (isWebSearchItem(actionItem)) {
      return [
        {
          id: "open",
          label: webItem?.actions[0].label ?? "Search Web",
          group: 0,
          shortcut: ["↵"],
          icon: Globe,
          run: () => void searchWeb(),
        },
        {
          id: "copy-query",
          label: "Copy Query",
          group: 1,
          icon: Copy,
          run: () => void copyText(searchTerm, "Copied query"),
        },
        searchScopeAction,
      ];
    }
    const isLocal = "path" in actionItem;
    const actions: LauncherAction[] = isLocal ? [{
      id: "open",
      label: "Open",
      group: 0,
      shortcut: ["↵"],
      icon: ArrowUpRight,
      run: () => void execute("open", actionItem),
    }] : actionItem.actions.map((action, index) => ({
      id: action.id,
      label: action.label,
      group: 0,
      shortcut: index === 0 ? ["↵"] : undefined,
      icon: ArrowUpRight,
      run: () => void runCommand(actionItem, action.id),
    }));
    if (isLocal) {
      actions.push({
        id: "reveal",
        label: revealLabel,
        group: 0,
        shortcut: formatShortcutParts(launcherShortcuts.reveal),
        icon: FolderOpen,
        run: () => void execute("reveal", actionItem),
      });
    }
    if (canOpenInTerminal(actionItem)) {
      actions.push({
        id: "open-in-terminal",
        label: "Open in Terminal",
        group: 0,
        shortcut: launcherShortcuts.open_in_terminal
          ? formatShortcutParts(launcherShortcuts.open_in_terminal)
          : undefined,
        icon: Terminal,
        run: () => void execute("open_in_terminal", actionItem),
      });
    }
    actions.push({
      id: "search-web",
      label: "Search Web",
      group: 0,
      shortcut: formatShortcutParts(launcherShortcuts.search_web),
      icon: Globe,
      run: () => void searchWeb(),
    });
    if (isLocal) {
      actions.push({
        id: "copy-path",
        label: "Copy Path",
        group: 1,
        shortcut: formatShortcutParts(launcherShortcuts.copy_path),
        icon: Copy,
        run: () => void copyText(actionItem.path, "Copied path"),
      });
    }
    actions.push({
      id: "copy-name",
      label: "Copy Name",
      group: 1,
      icon: FileText,
      run: () => void copyText(actionItem.name, "Copied name"),
    }, searchScopeAction);
    if (!isLocal && actionItem.extension !== "core") {
      actions.push({
        id: "configure", label: "Configure Extension…", group: 2, icon: Settings,
        run: () => {
          closeMenu();
          void commands.openPreferences({ extension: actionItem.extension })
            .catch((reason) => setError(errorMessage(reason)));
        },
      });
    }
    return actions;
  }, [actionItem, searchTerm, launcherShortcuts, webItem, activeScope, awaitingResults]);

  const filteredActions = useMemo(() => {
    const q = actionFilter.trim().toLowerCase();
    if (!q) return allActions;
    return allActions.filter((action) => action.label.toLowerCase().includes(q));
  }, [allActions, actionFilter]);

  const safeActionIndex = filteredActions.length
    ? Math.min(actionIndex, filteredActions.length - 1)
    : 0;

  function handleActionPanelKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" || matchesShortcut(event, launcherShortcuts.actions)) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      return;
    }
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      event.stopPropagation();
      if (filteredActions.length) setActionIndex((i) => (i + 1) % filteredActions.length);
      return;
    }
    if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      event.stopPropagation();
      if (filteredActions.length) setActionIndex((i) => (i - 1 + filteredActions.length) % filteredActions.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      filteredActions[safeActionIndex]?.run();
    }
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;

    if (prompt) {
      if (event.key === "Escape") {
        event.preventDefault();
        setError("");
        setPrompt(undefined);
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) void runCommand(prompt.row, prompt.action, argument);
      }
      return;
    }

    if (matchesShortcut(event, launcherShortcuts.actions) && selected) {
      event.preventDefault();
      if (actionItem) closeMenu();
      else openMenu();
      return;
    }

    if (matchesShortcut(event, launcherShortcuts.search_web) && hasQuery) {
      event.preventDefault();
      void searchWeb();
      return;
    }

    if (!awaitingResults && selected && canOpenInTerminal(selected) && matchesShortcut(event, launcherShortcuts.open_in_terminal)) {
      event.preventDefault();
      if (!event.repeat) void execute("open_in_terminal", selected);
      return;
    }

    if (!awaitingResults && selected && "path" in selected) {
      if (matchesShortcut(event, launcherShortcuts.reveal)) {
        event.preventDefault();
        void execute("reveal", selected);
        return;
      }
      if (matchesShortcut(event, launcherShortcuts.copy_path)) {
        event.preventDefault();
        void copyText(selected.path, "Copied path");
        return;
      }
    }

    if (event.key === "Escape") {
      event.preventDefault();
      if (actionRowId !== null) closeMenu();
      else if (query) changeQuery("");
      else if (native) void commands.hideWindow().catch((reason: unknown) => setError(errorMessage(reason)));
      return;
    }

    if (actionItem || event.target !== input.current) return;

    const nav = event.key === "ArrowDown" || (event.ctrlKey && event.key === "n") ? 1
      : event.key === "ArrowUp" || (event.ctrlKey && event.key === "p") ? -1
      : 0;
    if (nav && orderedItems.length) {
      event.preventDefault();
      const next = (selectedPosition + nav + orderedItems.length) % orderedItems.length;
      setSelection(rowId(orderedItems[next]));
    } else if (event.key === "Enter") {
      event.preventDefault();
      void execute("open");
    }
  }

  const resultsPending = native && (index.indexing || awaitingResults);
  const localCount = orderedItems.length - (webItem ? 1 : 0);
  const noResultsTitle = index.indexing ? "Indexing…"
    : awaitingResults ? "Searching…"
    : activeScope !== "all" && activeScope !== "apps" && index.roots.length === 0 ? "Add a folder to search files"
    : "No local results";
  const showAddFolder = native && !resultsPending && index.roots.length === 0;
  const displayError = error || index.error;
  const notice = displayError && <div className="notice" role="alert">{displayError}</div>;
  let optionCursor = 0;

  return (
    <main ref={launcher} className="launcher" onKeyDown={handleKey} onContextMenu={(event) => event.preventDefault()}>
      <div className={"launcher-shell" + (showTutorial ? " has-tutorial" : "")}>
        <div className="search-field">
          <span className="search-logo" aria-hidden="true"><span className="search-logo-glyph" /></span>
          {prompt && <span className="argument-title">{prompt.row.name}</span>}
          <input ref={input} type="text" role="combobox"
            autoComplete="off" spellCheck={false} maxLength={256}
            aria-label={prompt?.label ?? "Search apps, files, folders, and commands"}
            aria-autocomplete="list" aria-expanded={hasQuery && !prompt}
            aria-controls={hasQuery && !prompt ? "beam-results" : undefined}
            aria-activedescendant={selected && !prompt ? "beam-option-" + selectedPosition : undefined}
            placeholder={prompt?.label ?? "Search apps, files, folders, and commands…"}
            value={prompt ? argument : query}
            onChange={(event) => prompt ? setArgument(event.target.value) : changeQuery(event.target.value)} />
          {prompt ? (
            <button className="open-button" disabled={!argument.trim()} onClick={() => void runCommand(prompt.row, prompt.action, argument)}>
              Open <CornerDownLeft size={12} />
            </button>
          ) : query ? (
            <button className="icon-button" aria-label="Clear search" onClick={() => { changeQuery(""); input.current?.focus(); }}>
              <X size={16} />
            </button>
          ) : shortcut && <kbd className="shortcut">{formatShortcut(shortcut)}</kbd>}
          {!hasQuery && displayError && (
            <span className="compact-error" role="alert" title={displayError} aria-label={displayError}>
              <CircleAlert size={16} aria-hidden="true" />
            </span>
          )}
          <button className="icon-button" type="button" title="Search scope" aria-label="Search scope" disabled={!native || !!prompt} onClick={openFolders}>
            <FolderOpen size={16} aria-hidden="true" />
          </button>
        </div>

        {showTutorial && (
          <Tutorial
            shortcut={shortcut}
            actionsShortcut={launcherShortcuts.actions}
            hasQuery={hasQuery}
            actionsOpen={Boolean(actionItem)}
            onComplete={(settings) => {
              onPreferencesChange(settings);
              requestAnimationFrame(() => {
                input.current?.focus();
                input.current?.select();
              });
            }}
            onError={setError}
          />
        )}
        {prompt && notice}
        {hasQuery && !prompt && (
          <section className={"launcher-body" + (actionItem ? " has-actions" : "")}>
                <div className="subbar">
                  <div className="scopes" role="group" aria-label="Search scope">
                    {index.available_scopes.map((option) => (
                      <button key={option} aria-pressed={activeScope === option}
                        onClick={() => changeScope(option)}>{scopeLabels[option]}</button>
                    ))}
                  </div>
                  {index.indexing && <span className="index-status" role="status"><LoaderCircle size={13} className="spin" /> Indexing</span>}
                  {!index.indexing && toast && (
                    <span className="launcher-toast" role="status"><Check size={12} aria-hidden="true" /> {toast}</span>
                  )}
                </div>

                <ul
                  id="beam-results"
                  ref={resultsListRef}
                  className="results"
                  role="listbox"
                  aria-label="Search results"
                  aria-busy={awaitingResults}
                  onScroll={syncWebSticky}
                >
                  {groups.map((group) => (
                    <Fragment key={group.key}>
                      <li role="presentation" className="result-group-title">
                        <span>{group.label}</span>
                        <span className="result-group-count">{group.items.length}</span>
                      </li>
                      {group.items.map((item) => {
                        const position = optionCursor++;
                        const subtitle = "path" in item ? location(item.path) : item.subtitle;
                        const kindLabel = "path" in item ? categoryShortLabels[item.category]
                          : item.kind === "instant" ? item.group : "Command";
                        return (
                          <li key={rowId(item)} id={"beam-option-" + position} role="option"
                            aria-selected={selectedPosition === position} className="result"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => selectItem(rowId(item))}
                            onDoubleClick={() => void execute("open", item)}>
                            <ResultIcon item={item} revision={iconRevision} />
                            <span className="item-text">
                              <strong>{item.name}</strong>
                              <span title={"path" in item ? item.path : subtitle}>{subtitle}</span>
                            </span>
                            <span className="item-kind">{kindLabel}</span>
                          </li>
                        );
                      })}
                    </Fragment>
                  ))}
                  {localCount === 0 && (resultsPending || showAddFolder) && (
                    <li role="presentation" className="empty-state">
                      {resultsPending && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
                      <p role="status">{noResultsTitle}</p>
                      {showAddFolder && (
                        <button className="text-button" onClick={openFolders}><FolderPlus size={15} /> Add a folder</button>
                      )}
                    </li>
                  )}
                  {webItem && (() => {
                    const position = optionCursor++;
                    const webParts = formatShortcutParts(launcherShortcuts.search_web);
                    const webShortcut = webParts.map((part, idx) => (
                      <Fragment key={`${part}-${idx}`}>
                        {!mac && idx > 0 && <span aria-hidden="true">+</span>}
                        <kbd>{part}</kbd>
                      </Fragment>
                    ));
                    return (
                      <li
                        key={webItem.id}
                        id={"beam-option-" + position}
                        role="option"
                        aria-selected={selectedPosition === position}
                        className={"result result-web-sticky" + (webStuck ? " is-stuck" : "")}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => selectItem(webItem.id)}
                        onDoubleClick={() => void execute("open", webItem)}
                      >
                        <ResultIcon item={webItem} revision={iconRevision} />
                        <span className="item-text">
                          <strong>{webItem.name}</strong>
                          <span>{webItem.subtitle}</span>
                        </span>
                        <span className="web-result-shortcut" aria-hidden="true">{webShortcut}</span>
                      </li>
                    );
                  })()}
                </ul>

                {notice}
                <footer className="footer">
                  <div className="navigation-hint">
                    <kbd><ArrowUp size={11} /></kbd>
                    <kbd><ArrowDown size={11} /></kbd>
                    <span>Navigate</span>
                  </div>
                  <div className="footer-actions">
                    <button className="open-button" disabled={!selected || awaitingResults || !openLabel} onClick={() => void execute("open")}>
                      {openLabel ?? "Unavailable"} <kbd><CornerDownLeft size={12} /></kbd>
                    </button>
                    <span className="footer-divider" aria-hidden="true" />
                    <button
                      ref={actionsTriggerRef}
                      type="button"
                      className={"actions-trigger" + (actionItem ? " is-open" : "")}
                      disabled={!selected}
                      aria-haspopup="menu"
                      aria-expanded={Boolean(actionItem)}
                      aria-keyshortcuts={launcherShortcuts.actions}
                      onClick={() => { if (actionItem) closeMenu(); else openMenu(); }}
                    >
                      Actions <kbd>{formatShortcut(launcherShortcuts.actions)}</kbd>
                    </button>
                  </div>
                </footer>

                {actionItem && (
                  <div
                    ref={actionPanelRef}
                    className="action-panel"
                    role="dialog"
                    aria-label="Actions"
                    onKeyDown={handleActionPanelKey}
                  >
                    <div className="action-panel-header" title={actionItem.name}>
                      {actionItem.name}
                    </div>
                    <div className="action-panel-list" role="menu">
                      {filteredActions.length > 0 ? filteredActions.map((action, idx) => {
                        const Icon = action.icon;
                        const prev = filteredActions[idx - 1];
                        const showDivider = prev && prev.group !== action.group;
                        const active = idx === safeActionIndex;
                        return (
                          <Fragment key={action.id}>
                            {showDivider && <div className="action-panel-divider" role="separator" />}
                            <button
                              type="button"
                              role="menuitem"
                              className={"action-panel-item" + (active ? " is-active" : "")}
                              onMouseEnter={() => setActionIndex(idx)}
                              onClick={() => action.run()}
                            >
                              <Icon size={15} aria-hidden="true" />
                              <span className="action-panel-label">{action.label}</span>
                              {action.shortcut && (
                                <span className="action-panel-keys">
                                  {action.shortcut.map((part, keyIdx) => <kbd key={keyIdx}>{part}</kbd>)}
                                </span>
                              )}
                            </button>
                          </Fragment>
                        );
                      }) : (
                        <div className="action-panel-empty">No matching actions</div>
                      )}
                    </div>
                    <div className="action-panel-search">
                      <input
                        ref={actionInputRef}
                        type="text"
                        value={actionFilter}
                        placeholder="Search for actions…"
                        aria-label="Search for actions"
                        onChange={(event) => {
                          setActionFilter(event.target.value);
                          setActionIndex(0);
                        }}
                      />
                    </div>
                  </div>
                )}
              </section>
            )}
      </div>
    </main>
  );
}
