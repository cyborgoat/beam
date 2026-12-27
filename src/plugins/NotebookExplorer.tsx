import { ContextMenu } from "@base-ui/react/context-menu";
import type { NoteItem, NoteResults } from "@beam/plugin-sdk";
import { ChevronRight, ExternalLink, FilePlus2, FileText, Folder, FolderInput, FolderOpen, FolderPlus, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { commands, type NoteRequest } from "../bindings";
import { t } from "../i18n";
import type { NotebookIndex } from "./notebook";
import "../ui/rowMenu.css";
import "./notebook.css";

const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/"), path.lastIndexOf("\\")));
const name = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
const clamp = (width: number) => Math.min(360, Math.max(160, width));
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function groupFiles(data?: NoteResults) {
  const groups = new Map<string, { folders: string[]; files: NoteItem[] }>();
  for (const path of data?.folders ?? []) groups.set(path, { folders: [], files: [] });
  for (const path of groups.keys()) if (path) groups.get(parent(path))?.folders.push(path);
  for (const item of data?.items ?? []) groups.get(parent(item.path))?.files.push(item);
  for (const group of groups.values()) {
    group.folders.sort((a, b) => collator.compare(name(a), name(b)));
    group.files.sort((a, b) => collator.compare(name(a.path), name(b.path)));
  }
  return groups;
}

function expand(paths: Set<string>, path: string) {
  const next = new Set(paths);
  for (let at = path; at; at = parent(at)) next.add(at);
  return next;
}

interface Props {
  index: NotebookIndex;
  active?: string;
  dirty: Set<string>;
  disabled: boolean;
  visible: boolean;
  open(id: string): void;
  create(folder: string): void;
  report(error: unknown): void;
}

export function NotebookExplorer({ index, active, dirty, disabled, visible, open, create, report }: Props) {
  const { key, notebook, pluginId, revision } = index;
  const [data, setData] = useState<NoteResults>();
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(key + ":width")) || 220));
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(key + ":expanded") ?? "[]")); }
    catch { return new Set(); }
  });
  const [creating, setCreating] = useState<string>();
  const [menu, setMenu] = useState<{ folder: string; file?: NoteItem }>();
  const [drop, setDrop] = useState<string>();
  const drag = useRef<NoteItem | null>(null);
  const current = useRef<HTMLButtonElement>(null);
  const groups = useMemo(() => groupFiles(data), [data]);
  const documentId = (item: NoteItem) => notebook + "/" + item.id;
  const selected = data?.items.find(item => documentId(item) === active)?.path;

  useEffect(() => {
    let generation = 0;
    const update = async () => {
      const id = ++generation;
      try {
        const result = JSON.parse(await index.read()) as NoteResults | null;
        if (id !== generation) return;
        if (result?.notebook !== notebook) throw new Error(t("Reconnect your notes folder."));
        setData(result);
      } catch (error) {
        if (id === generation) { setData(undefined); report(error); }
      }
    };
    const unsubscribe = index.subscribe(update);
    void update();
    return () => { generation++; unsubscribe(); };
  }, [index, notebook, report]);

  useEffect(() => {
    if (!selected || !visible) return;
    setExpanded(paths => expand(paths, parent(selected)));
    const frame = requestAnimationFrame(() => current.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [active, selected, visible]);
  useEffect(() => { localStorage.setItem(key + ":expanded", JSON.stringify([...expanded])); }, [key, expanded]);
  useEffect(() => { localStorage.setItem(key + ":width", String(width)); }, [key, width]);
  useEffect(() => {
    if (!drop || expanded.has(drop)) return;
    const timer = setTimeout(() => setExpanded(paths => expand(paths, drop)), 600);
    return () => clearTimeout(timer);
  }, [drop, expanded]);

  const toggle = (path: string) => setExpanded(paths => {
    const next = new Set(paths);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    return next;
  });
  const request = (value: NoteRequest) => commands.pluginNotes(pluginId, revision, value);
  const move = async (file: NoteItem, folder: string) => {
    if (!file.revision || folder === parent(file.path)) return;
    try {
      await request({ kind: "move_document", id: file.id, revision: file.revision, notebook, folder });
      setExpanded(paths => expand(paths, folder));
    } catch (error) { index.invalidate(); report(error); }
  };
  const beginGroup = (folder: string) => {
    setExpanded(paths => expand(paths, folder));
    setCreating(folder);
  };
  const addGroup = async (folder: string, name: string) => {
    setCreating(undefined);
    try {
      const path = JSON.parse(await request({ kind: "create_folder", notebook, parent: folder, name }));
      setExpanded(paths => expand(paths, path));
      index.invalidate();
    } catch (error) { report(error); }
  };
  const endDrag = () => { drag.current = null; setDrop(undefined); };
  const destination = (event: DragEvent) => (event.target as Element).closest<HTMLElement>("[data-folder]")?.dataset.folder ?? "";
  const dragOver = (event: DragEvent<HTMLElement>) => {
    if (!drag.current) return;
    event.preventDefault();
    const folder = destination(event);
    const valid = folder !== parent(drag.current.path);
    event.dataTransfer.dropEffect = valid ? "move" : "none";
    setDrop(valid ? folder : undefined);
    const tree = event.currentTarget.querySelector(".notebook-tree")!;
    const { top, bottom } = tree.getBoundingClientRect();
    if (event.clientY < top + 24) tree.scrollTop -= 12;
    if (event.clientY > bottom - 24) tree.scrollTop += 12;
  };

  function rows(folder: string, depth: number): ReactNode {
    const group = groups.get(folder);
    const paddingLeft = 8 + depth * 15;
    return <>
      {creating === folder && <div className="notebook-row" style={{ paddingLeft }}>
        <Folder size={15}/><input autoFocus placeholder={t("Group name")} aria-label={t("Group name")}
          onBlur={() => setCreating(undefined)} onKeyDown={event => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") setCreating(undefined);
            const value = event.currentTarget.value.trim();
            if (event.key === "Enter" && value) void addGroup(folder, value);
          }} />
      </div>}
      {group?.folders.map(path => {
        const shown = expanded.has(path);
        const Icon = shown ? FolderOpen : Folder;
        return <div key={path} data-folder={path}>
          <button className="notebook-row" title={path} style={{ paddingLeft }} aria-expanded={shown}
            data-drop={drop === path || undefined} onClick={() => toggle(path)}>
            <ChevronRight size={12}/><Icon size={15}/><span>{name(path)}</span>
          </button>
          {shown && rows(path, depth + 1)}
        </div>;
      })}
      {group?.files.map(item => {
        const id = documentId(item);
        const isActive = active === id;
        return <button key={item.id} className="notebook-row" data-file={item.id} ref={isActive ? current : undefined}
          aria-current={isActive || undefined} style={{ paddingLeft: paddingLeft + 18 }} title={item.problem ?? item.metadataError ?? item.path}
          draggable={!!item.revision} onClick={() => open(id)} onDragStart={event => {
            drag.current = item;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("application/x-beam-note", item.id);
          }} onDragEnd={endDrag}>
          <FileText size={15}/><span>{name(item.path)}</span>
          {dirty.has(id) && <i role="img" aria-label={t("Unsaved changes")}/>}
        </button>;
      })}
    </>;
  }

  const file = menu?.file;
  const folder = menu?.folder ?? "";
  const external = (reveal: boolean) => file && void request({ kind: "open", id: file.id, reveal }).catch(report);
  return <ContextMenu.Root disabled={disabled || !data} onOpenChange={(show, details) => {
    if (!show) return setMenu(undefined);
    const target = details.event.target;
    if (!(target instanceof Element)) return;
    const id = target.closest<HTMLElement>("[data-file]")?.dataset.file;
    setMenu({ folder: target.closest<HTMLElement>("[data-folder]")?.dataset.folder ?? "",
      file: id ? data?.items.find(item => item.id === id) : undefined });
  }}>
    <ContextMenu.Trigger render={<aside className="notebook-files" hidden={!visible} aria-label={t("Files")}
      style={{ width }} inert={disabled} onDragOver={dragOver}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined); }}
      onDrop={event => {
        if (!drag.current) return;
        event.preventDefault();
        void move(drag.current, destination(event));
        endDrag();
      }}>
      <header data-drop={drop === "" || undefined}>
        <strong>{t("Files")}</strong>
        <button className="icon-button" title={t("New Note")} aria-label={t("New Note")} disabled={!data}
          onClick={() => create("")}><FilePlus2 size={15}/></button>
        <button className="icon-button" title={t("New Group")} aria-label={t("New Group")} disabled={!data}
          onClick={() => beginGroup("")}><FolderPlus size={15}/></button>
      </header>
      <div className="notebook-tree">{rows("", 0)}</div>
      <div role="separator" aria-orientation="vertical" tabIndex={0} aria-label={t("Resize file sidebar")}
        aria-valuenow={width} aria-valuemin={160} aria-valuemax={360}
        onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) setWidth(clamp(event.clientX)); }}
        onDoubleClick={() => setWidth(220)} onKeyDown={event => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            setWidth(clamp(width + (event.key === "ArrowRight" ? 10 : -10)));
          }
        }}/>
    </aside>} />
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="manager-positioner" collisionPadding={6}>
        <ContextMenu.Popup className="manager-menu row-menu" onKeyDown={e => e.stopPropagation()}>
          {file ? <>
            <ContextMenu.Item onClick={() => open(documentId(file))}><FileText size={14}/>{t("Open")}</ContextMenu.Item>
            <ContextMenu.SubmenuRoot>
              <ContextMenu.SubmenuTrigger disabled={!file.revision}><FolderInput size={14}/>{t("Move to")}<ChevronRight size={13} style={{ marginLeft: "auto" }}/></ContextMenu.SubmenuTrigger>
              <ContextMenu.Portal>
                <ContextMenu.Positioner className="manager-positioner" collisionPadding={6}>
                  <ContextMenu.Popup className="manager-menu row-menu">
                    {data?.folders.map(path => <ContextMenu.Item key={path} disabled={path === folder}
                      title={path} onClick={() => void move(file, path)}><Folder size={14}/><span>{path || t("Notes folder")}</span></ContextMenu.Item>)}
                  </ContextMenu.Popup>
                </ContextMenu.Positioner>
              </ContextMenu.Portal>
            </ContextMenu.SubmenuRoot>
            <ContextMenu.Separator className="row-menu-divider"/>
            <ContextMenu.Item onClick={() => external(true)}><Search size={14}/>{t("Reveal in Folder")}</ContextMenu.Item>
            <ContextMenu.Item onClick={() => external(false)}><ExternalLink size={14}/>{t("Open in Default Editor")}</ContextMenu.Item>
          </> : <>
            <ContextMenu.Item onClick={() => create(folder)}><FilePlus2 size={14}/>{t("New Note")}</ContextMenu.Item>
            <ContextMenu.Item onClick={() => beginGroup(folder)}><FolderPlus size={14}/>{t("New Group")}</ContextMenu.Item>
            {folder && <ContextMenu.Item onClick={() => toggle(folder)}><FolderOpen size={14}/>{expanded.has(folder) ? t("Collapse") : t("Expand")}</ContextMenu.Item>}
          </>}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}
