import { Menu } from "@base-ui/react/menu";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AppWindow, ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, ChevronRight, CircleAlert,
  Command, CornerDownLeft, File, Folder, FolderOpen, FolderPlus, LoaderCircle,
  RefreshCw, X,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { commands, type IndexStatus, type ItemAction, type ItemRecord, type SearchScope } from "./bindings";

const native = isTauri();
const mac = /Mac/.test(navigator.platform);
const logoUrl = new URL("../src-tauri/icons/64x64.png", import.meta.url).href;
const scopeOptions: { value: SearchScope; label: string }[] = [
  { value: "all", label: "All" },
  { value: "apps", label: "Apps" },
  { value: "files", label: "Files" },
];
const emptyIndex: IndexStatus = { roots: [], indexing: native, error: null };
const emptyItems: ItemRecord[] = [];
const revealLabel = mac ? "Reveal in Finder" : "Reveal in File Explorer";
const actionsTriggerId = "beam-actions-trigger";
let querySequence = Number(sessionStorage.getItem("beam.searchSequence")) || 0;

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function location(path: string): string {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (separator < 0) return path;
  const atRoot = separator === 0 || (separator === 2 && path[1] === ":");
  return path.slice(0, atRoot ? separator + 1 : separator);
}

export function App() {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [view, setView] = useState<"search" | "folders">("search");
  const [index, setIndex] = useState(emptyIndex);
  const [revision, setRevision] = useState(0);
  const [shortcut, setShortcut] = useState<string | null>(null);
  const [response, setResponse] = useState<{ key: string; items: ItemRecord[] }>();
  const [selection, setSelection] = useState<string | null>(null);
  const [actionPath, setActionPath] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const launcher = useRef<HTMLElement>(null);
  const actionPending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const firstAction = useRef<HTMLDivElement>(null);
  const focusActionOnOpen = useRef(false);
  const searchTerm = query.trim();
  const hasQuery = searchTerm.length > 0;
  const searchKey = scope + ":" + searchTerm;
  const items = hasQuery && response?.key === searchKey ? response.items : emptyItems;
  const selectedPosition = Math.max(0, items.findIndex((item) => item.path === selection));
  const selected = items[selectedPosition];
  const actionItem = actionPath === null ? undefined : items.find((item) => item.path === actionPath);
  const awaitingResults = native && hasQuery && response?.key !== searchKey;

  useEffect(() => {
    if (!native) return;

    let active = true;
    let statusRequest = 0;
    function reportError(reason: unknown) {
      if (active) setError(message(reason));
    }

    function update() {
      const request = ++statusRequest;
      commands.indexStatus().then((status) => {
        if (!active || request !== statusRequest) return;
        setIndex(status);
        setRevision((value) => value + 1);
      }).catch(reportError);
    }

    commands.globalShortcut().then((value) => {
      if (active) setShortcut(value);
    }).catch(reportError);

    const onIndex = listen("launcher://index-updated", update).then((stop) => {
      if (active) update();
      return stop;
    }).catch(reportError);
    const onSummon = listen("launcher://summoned", () => {
      if (!active) return;
      setActionPath(null);
      update();
      requestAnimationFrame(() => {
        const field = input.current;
        if (field) {
          field.focus();
          field.select();
        } else {
          addButton.current?.focus();
        }
      });
    }).catch(reportError);
    return () => {
      active = false;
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
        if (active) setError(message(reason));
      });
    });
    observer.observe(element, { box: "border-box" });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!native || view !== "search" || !searchTerm) return;

    let active = true;
    const id = ++querySequence;
    sessionStorage.setItem("beam.searchSequence", String(id));

    commands.searchQuery(searchTerm, scope, id).then((result) => {
      if (active && result.query_id === id) {
        setResponse({ key: searchKey, items: result.items });
        setSelection((current) => result.items.some((item) => item.path === current)
          ? current
          : result.items[0]?.path ?? null);
      }
    }).catch((reason: unknown) => {
      if (active) {
        setResponse({ key: searchKey, items: [] });
        setError(message(reason));
      }
    });

    return () => { active = false; };
  }, [searchTerm, scope, revision, searchKey, view]);

  useEffect(() => {
    if (view === "search") input.current?.focus();
    else addButton.current?.focus();
  }, [view]);

  useEffect(() => {
    if (selected) document.getElementById("beam-option-" + selectedPosition)?.scrollIntoView({ block: "nearest" });
  }, [selected?.path, selectedPosition]);

  useEffect(() => {
    if (actionPath === null) return;
    if (!actionItem) {
      focusActionOnOpen.current = false;
      setActionPath(null);
      input.current?.focus();
    } else if (focusActionOnOpen.current) {
      const frame = requestAnimationFrame(() => {
        focusActionOnOpen.current = false;
        firstAction.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [actionPath, actionItem]);

  function changeQuery(value: string) {
    setQuery(value);
    if (value.trim() === searchTerm) return;
    setResponse(undefined);
    setSelection(null);
    setActionPath(null);
    setError("");
  }

  function changeScope(value: SearchScope) {
    setScope(value);
    setSelection(null);
    setActionPath(null);
    setError("");
    input.current?.focus();
  }

  function openFolders() {
    setError("");
    setActionPath(null);
    setView("folders");
  }

  function closeMenu() {
    focusActionOnOpen.current = false;
    setActionPath(null);
    input.current?.focus();
  }

  async function execute(action: ItemAction, item = selected) {
    if (!item || actionPending.current) return;
    actionPending.current = true;
    closeMenu();
    setError("");
    try {
      await commands.executeAction(item.path, action);
      setRevision((value) => value + 1);
    } catch (reason) {
      setError(message(reason));
    } finally {
      actionPending.current = false;
    }
  }

  async function updateFolders(operation: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await operation();
      setIndex(await commands.indexStatus());
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
      addButton.current?.focus();
    }
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;

    if (event.key === "Escape") {
      event.preventDefault();
      if (actionPath !== null) closeMenu();
      else if (view === "folders") setView("search");
      else if (query) changeQuery("");
      else if (native) void commands.hideWindow().catch((reason: unknown) => setError(message(reason)));
      return;
    }

    if (view !== "search") return;

    const modifier = mac ? event.metaKey : event.ctrlKey;
    if (modifier && event.key.toLowerCase() === "k" && selected) {
      event.preventDefault();
      if (actionItem) closeMenu();
      else {
        focusActionOnOpen.current = true;
        setActionPath(selected.path);
      }
      return;
    }

    if (actionItem || event.target !== input.current) return;

    const nav = event.key === "ArrowDown" || (event.ctrlKey && event.key === "n") ? 1
      : event.key === "ArrowUp" || (event.ctrlKey && event.key === "p") ? -1
      : 0;
    if (nav && items.length) {
      event.preventDefault();
      const next = (selectedPosition + nav + items.length) % items.length;
      setSelection(items[next].path);
    } else if (event.key === "Enter") {
      event.preventDefault();
      void execute("open");
    }
  }

  const resultsPending = native && (index.indexing || awaitingResults);
  const noResultsTitle = !native ? "Open the Beam desktop app"
    : index.indexing && !items.length ? "Indexing…"
    : awaitingResults ? "Searching…"
    : scope === "files" && index.roots.length === 0 ? "Add a folder to search files"
    : "No results";
  const showAddFolder = native && !resultsPending && index.roots.length === 0;
  const displayError = error || index.error;
  const notice = displayError && <div className="notice" role="alert">{displayError}</div>;

  return (
    <main ref={launcher} className="launcher" onKeyDown={handleKey} onContextMenu={(event) => event.preventDefault()}>
      {view === "search" ? (
        <>
          <div className="search-field">
            <span className="search-logo"><img src={logoUrl} alt="" /></span>
            <input ref={input} type="text" role="combobox"
              autoComplete="off" spellCheck={false} maxLength={256}
              aria-label="Search apps, files, and folders"
              aria-autocomplete="list" aria-expanded={hasQuery}
              aria-controls={hasQuery ? "beam-results" : undefined}
              aria-activedescendant={selected ? "beam-option-" + selectedPosition : undefined}
              placeholder="Search apps, files, and folders"
              value={query} onChange={(event) => changeQuery(event.target.value)} />
            {query ? (
              <button className="icon-button" aria-label="Clear search" onClick={() => { changeQuery(""); input.current?.focus(); }}>
                <X size={17} />
              </button>
            ) : shortcut && <kbd className="shortcut">{shortcut}</kbd>}
            {!hasQuery && displayError && (
              <span className="compact-error" role="alert" title={displayError} aria-label={displayError}>
                <CircleAlert size={16} aria-hidden="true" />
              </span>
            )}
            <button className="icon-button" type="button" title="Indexed folders" aria-label="Indexed folders" onClick={openFolders}>
              <FolderOpen size={17} aria-hidden="true" />
            </button>
          </div>

          {hasQuery && (
            <section className="dropdown">
              <div className="subbar">
                <div className="scopes" role="group" aria-label="Search scope">
                  {scopeOptions.map((option) => (
                    <button key={option.value} aria-pressed={scope === option.value}
                      onClick={() => changeScope(option.value)}>{option.label}</button>
                  ))}
                </div>
                {index.indexing && <span className="index-status" role="status"><LoaderCircle size={13} className="spin" /> Indexing</span>}
              </div>

              <div className="results-area">
                <ul id="beam-results" className="results" role="listbox" aria-label="Search results" aria-busy={awaitingResults}>
                  {items.map((item, position) => {
                    const ItemIcon = item.kind === "app" ? AppWindow : item.kind === "folder" ? Folder : File;
                    return (
                      <li key={item.path} id={"beam-option-" + position} role="option"
                        aria-selected={selectedPosition === position} className="result"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => { setSelection(item.path); closeMenu(); }}
                        onDoubleClick={() => void execute("open", item)}>
                        <span className={"item-icon " + item.kind}><ItemIcon size={18} strokeWidth={1.8} /></span>
                        <span className="item-text"><strong>{item.name}</strong><span title={item.path}>{location(item.path)}</span></span>
                        <span className="item-kind">{item.kind}</span>
                        <ChevronRight className="result-chevron" size={15} aria-hidden="true" />
                      </li>
                    );
                  })}
                </ul>
                {items.length === 0 && (
                  <div className="empty-state">
                    {resultsPending && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
                    <p role="status">{noResultsTitle}</p>
                    {showAddFolder && (
                      <button className="text-button" onClick={openFolders}><FolderPlus size={15} /> Add a folder</button>
                    )}
                  </div>
                )}
              </div>

              {notice}
              <footer className="footer">
                <div className="navigation-hint"><kbd><ArrowUp size={12} /></kbd><kbd><ArrowDown size={12} /></kbd> Navigate</div>
                <div className="footer-actions">
                  <button className="open-button" disabled={!selected} onClick={() => void execute("open")}>
                    Open <kbd><CornerDownLeft size={13} /></kbd>
                  </button>
                  <Menu.Root modal={false} open={Boolean(actionItem)} triggerId={actionsTriggerId}
                    onOpenChange={(open) => setActionPath(open ? selected?.path ?? null : null)}>
                    <Menu.Trigger id={actionsTriggerId} disabled={!selected} aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}>
                      Actions <kbd>{mac ? <Command size={12} /> : "Ctrl"} K</kbd>
                    </Menu.Trigger>
                    <Menu.Portal>
                      <Menu.Positioner className="action-positioner" side="top" align="end" sideOffset={9}>
                        <Menu.Popup className="action-menu" aria-label="Result actions" finalFocus={input}
                          onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
                          {actionItem && (
                            <>
                              <Menu.Item className="action-item" ref={firstAction} onClick={() => void execute("open", actionItem)}>
                                <ArrowUpRight size={16} /> Open
                              </Menu.Item>
                              <Menu.Item className="action-item" onClick={() => void execute("reveal", actionItem)}>
                                <FolderOpen size={16} /> {revealLabel}
                              </Menu.Item>
                            </>
                          )}
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.Root>
                </div>
              </footer>
            </section>
          )}
        </>
      ) : (
        <section className="dropdown" aria-label="Indexed folders">
          <header className="topbar">
            <button className="toolbar-button" onClick={() => setView("search")}>
              <ArrowLeft size={16} /> Search
            </button>
            <button className="toolbar-button" disabled={!native || busy || index.indexing}
              onClick={() => void updateFolders(() => commands.refreshIndex())}>
              <RefreshCw size={14} className={index.indexing ? "spin" : undefined} /> {index.indexing ? "Indexing" : "Refresh index"}
            </button>
          </header>
          <section className="folders-view">
            <div className="folders-heading">
              <div>
                <h1>Indexed folders</h1>
                <p>Beam searches filenames and paths inside these folders.</p>
              </div>
              <button ref={addButton} className="primary-button" disabled={!native || busy}
                onClick={() => void updateFolders(() => commands.chooseFolder())}><FolderPlus size={16} /> Add folder</button>
            </div>
            {index.roots.length ? (
              <ul className="folder-list">
                {index.roots.map((path) => (
                  <li key={path}><span className="item-icon folder"><Folder size={18} /></span>
                    <span className="folder-path" title={path}>{path}</span>
                    <button className="icon-button" disabled={busy} aria-label={"Remove " + path}
                      onClick={() => void updateFolders(() => commands.removeFolder(path))}><X size={17} /></button>
                  </li>
                ))}
              </ul>
            ) : <div className="folders-empty"><FolderOpen size={24} strokeWidth={1.6} /> No folders indexed yet.</div>}
          </section>
          {notice}
          <footer className="footer"><div className="navigation-hint"><kbd>Esc</kbd> Back to search</div></footer>
        </section>
      )}
    </main>
  );
}
