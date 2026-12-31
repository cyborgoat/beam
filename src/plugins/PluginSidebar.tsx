import { ContextMenu } from "@base-ui/react/context-menu";
import { ChevronDown, ChevronRight, PanelLeft } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState, useMemo, type ReactNode } from "react";
import type { Sidebar, SidebarAction, SidebarItem, SidebarEvent } from "@beam/plugin-sdk";
import type { DraftRow } from "./editorTabs";
import type { PluginBundle } from "../bindings";
import { useWorkspaceFiles, type Attachment, type RenameSource } from "./WorkspaceFiles";
import { SidebarRow } from "./components/SidebarRow";
import { canMoveFolderTo } from "./navigation";
import { resolveIconGlyph } from "../pluginGlyphs";
import { label, t } from "../i18n";
import { errorMessage } from "../preferences-client";
import { ConfirmDialog } from "../ui/controls";
import "../ui/rowMenu.css";
import "./sidebar.css";

export const sidebarKey = (plugin: string, id: string) => "sidebar:" + JSON.stringify([plugin, id]);
const clamp = (n: number) => Math.min(360, Math.max(160, n));
type Props = {
  storageKey: string;
  model: Sidebar;
  bundle?: PluginBundle;
  visible: boolean;
  disabled?: boolean;
  dirty?: Set<string>;
  drafts?: DraftRow[];
  openDraft?(key: number): void;
  dispatch(event: SidebarEvent, reply?: (error?: string) => void): number | undefined;
  openDocument?(documentId: string, preview: boolean): void;
};

type MoveSource = Attachment | { path: string };
const canMoveTo = (source: MoveSource, parent: string) =>
  "path" in source ? canMoveFolderTo(source.path, parent) : source.folder !== parent;

type Prompt = { itemId?: string; action: SidebarAction; source?: RenameSource; childIcon?: string };
type PendingAction = {
  confirmation: NonNullable<SidebarAction["confirmation"]>;
} & ({ actionId: string; itemId?: string } | { attachment: Attachment });

function SidebarPrompt({ prompt, dispatch, rename, close }: {
  prompt: Prompt; dispatch: Props["dispatch"]; rename(file: RenameSource, name: string): Promise<void>; close(): void;
}) {
  const { itemId, action, source } = prompt;
  const name = action.promptValue ?? "";
  const dot = action.rename === "file" ? name.lastIndexOf(".") : -1;
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Focus after the context menu returns focus to its trigger.
    const frame = requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(0, dot > 0 ? dot : name.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [prompt, dot, name]);
  useEffect(() => {
    if (error) input.current?.focus();
  }, [error]);
  function finish(message?: string) {
    if (!message) return close();
    setBusy(false);
    setError(message);
  }
  return (
    <div className="plugin-sidebar-prompt">
      <input
        ref={input}
        defaultValue={name}
        placeholder={action.prompt}
        aria-label={action.prompt}
        aria-invalid={!!error || undefined}
        readOnly={busy}
        onChange={() => setError(undefined)}
        onBlur={() => { if (!busy && (!error || action.rename || prompt.childIcon)) close(); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (busy || e.nativeEvent.isComposing || e.repeat) return;
          if (e.key === "Escape") { e.preventDefault(); close(); }
          if (e.key !== "Enter") return;
          e.preventDefault();
          const value = e.currentTarget.value.trim();
          if (action.rename && !value) return finish(t("Enter a name."));
          if (action.rename && value === name) return close();
          setBusy(true);
          if (source) {
            void rename(source, value).then(close, reason => finish(label(errorMessage(reason))));
            return;
          }
          const sent = dispatch({ type: "sidebar_action", actionId: action.id, itemId, value }, finish);
          if (sent === undefined) close();
        }}
      />
      {error && <div role="alert" className="ext-field-error">{error}</div>}
    </div>
  );
}

function SidebarView({ storageKey: key, model, bundle, visible, disabled, dirty, dispatch, openDocument, drafts, openDraft }: Props) {
  const files = useWorkspaceFiles(model.workspaceFiles, bundle, visible);
  const [width, setWidth] = useState(() => clamp(Number(localStorage.getItem(key + ":width")) || 220));
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(key + ":expanded") ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const [query, setQuery] = useState(model.search ?? "");
  // Keep typing local while the worker serializes search events. Older
  // responses can update the rows without replacing newer input.
  const pendingSearch = useRef<string>(undefined);
  useEffect(() => {
    if (pendingSearch.current !== undefined && pendingSearch.current !== model.search) return;
    pendingSearch.current = undefined;
    setQuery(model.search ?? "");
  }, [model.search]);
  useEffect(() => {
    const parent = tree.current?.closest<HTMLElement>(".ext-view");
    if (parent) parent.style.setProperty("--sidebar-width", width + "px");
    return () => { parent?.style.removeProperty("--sidebar-width"); };
  }, [width]);
  const [menu, setMenu] = useState<SidebarItem>();
  const [attachment, setAttachment] = useState<Attachment>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [pending, setPending] = useState<PendingAction>();
  const [drop, setDrop] = useState<string>();
  const [destination, setDestination] = useState<{ folder: string; move: boolean }>();
  const drag = useRef<string | MoveSource>(undefined);
  const current = useRef<HTMLButtonElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const { items, parents, targets, folders } = useMemo(() => {
    const items = new Map<string, SidebarItem>();
    const parents = new Map<string, string>();
    const targets = new Map<string, string>();
    const folders = new Map<string, string>();
    function visit(rows: SidebarItem[], fileTree: boolean, parent?: string, path = "") {
      for (const item of rows) {
        items.set(item.id, item);
        if (parent) parents.set(item.id, parent);
        if (item.dropTarget) targets.set(item.id, path + item.title);
        if (fileTree && item.workspaceFolder) folders.set(item.id, item.workspaceFolder);
        if (item.children) visit(item.children, fileTree, item.id, path + item.title + "/");
      }
    }
    for (const section of model.sections) visit(section.items, section.id === model.workspaceFiles?.sectionId);
    return { items, parents, targets, folders };
  }, [model]);
  useEffect(() => {
    localStorage.setItem(key + ":width", String(width));
  }, [key, width]);
  useEffect(() => {
    localStorage.setItem(key + ":expanded", JSON.stringify([...expanded]));
  }, [key, expanded]);
  const activeDraft = drafts?.find(draft => draft.active);
  useEffect(() => {
    const changes = model.remappedIds;
    if (!changes) return;
    setExpanded(old => {
      const next = new Set<string>();
      for (const id of old) {
        const updated = Object.hasOwn(changes, id) ? changes[id] : id;
        if (updated !== null) next.add(updated);
      }
      return next;
    });
  }, [model.remappedIds]);
  useEffect(() => {
    if (!visible || (!model.selected && !activeDraft)) return;
    const parent = activeDraft ? activeDraft.parentId : parents.get(model.selected!);
    setExpanded((old) => {
      const next = new Set(old);
      for (let p = parent; p; p = parents.get(p)) next.add(p);
      return next;
    });
    const frame = requestAnimationFrame(() => current.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [visible, model.selected, parents, activeDraft?.key, activeDraft?.parentId]);
  useEffect(() => {
    if (!drop || expanded.has(drop)) return;
    const timer = setTimeout(() => setExpanded((old) => new Set(old).add(drop)), 600);
    return () => clearTimeout(timer);
  }, [drop, expanded]);
  function run(action: SidebarAction, itemId?: string, value?: string) {
    if (action.confirmation) {
      setPending({ actionId: action.id, itemId, confirmation: action.confirmation });
      return;
    }
    if (action.prompt && value === undefined) {
      const documentId = itemId && items.get(itemId)?.documentId;
      const workspace = model.workspaceFiles?.workspace;
      const source = itemId && documentId && workspace && action.workspaceRevision && action.promptValue ? {
        documentId, workspace, folder: folders.get(parents.get(itemId) ?? "") ?? "",
        file: { name: action.promptValue, revision: action.workspaceRevision },
      } : undefined;
      const creating = !action.rename && model.workspaceFiles && (!itemId || folders.has(itemId));
      if (creating && itemId) setExpanded(old => new Set(old).add(itemId));
      setPrompt({ action, itemId, source, childIcon: creating ? action.icon ?? "file" : undefined });
      return;
    }
    dispatch({ type: "sidebar_action", actionId: action.id, itemId, value });
  }
  function renameAttachment(file: Attachment) {
    setPrompt({ source: file, action: {
      id: "rename", label: t("Rename"), prompt: t("File name"), promptValue: file.file.name, rename: "file",
    } });
  }
  function naming(itemId?: string, file?: Attachment) {
    if (!prompt || prompt.itemId !== itemId) return;
    if (!itemId && (prompt.source?.folder !== file?.folder || prompt.source?.file.name !== file?.file.name)) return;
    return <SidebarPrompt key={file?.file.name ?? prompt.action.id} prompt={prompt} dispatch={dispatch} rename={files.rename}
      close={() => setPrompt(old => old === prompt ? undefined : old)} />;
  }
  const attachmentEditor = (file: Attachment) => naming(undefined, file);
  function newRow(level: number, parentId?: string) {
    if (!prompt?.childIcon || prompt.itemId !== parentId) return;
    const Icon = resolveIconGlyph(prompt.childIcon);
    return <SidebarRow level={level} icon={<Icon size={15} />} label={prompt.action.label} editor={naming(parentId)} />;
  }
  function draftRows(level: number, parentId?: string, sectionId?: string) {
    const Icon = resolveIconGlyph("file");
    return drafts?.map(draft => draft.parentId === parentId && (!sectionId || sectionId === draft.sectionId) && (
      <button
        key={draft.key}
        type="button"
        title={draft.path}
        ref={draft.active ? current : undefined}
        aria-current={draft.active || undefined}
        className="plugin-sidebar-row plugin-sidebar-draft"
        style={{ paddingLeft: 8 + level * 14 }}
        onClick={() => openDraft?.(draft.key)}
        onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}
      >
        <Icon size={15} />
        <span>{draft.title}</span>
        <small>{t("Draft")}</small>
      </button>
    ));
  }
  function rows(entries: SidebarItem[], fileTree: boolean, level = 0): ReactNode {
    return entries.map((item) => {
      const Icon = resolveIconGlyph(item.icon ?? (item.children ? "folder" : "file"));
      const shown = expanded.has(item.id);
      const movable = files.canMoveFolder && folders.get(item.id);
      return (
        <div key={item.id} data-target={item.dropTarget ? item.id : undefined}
          data-workspace-target={fileTree && item.workspaceFolder ? item.id : undefined}>
          <SidebarRow
            level={level}
            icon={<Icon size={15} />}
            label={item.title}
            editor={prompt?.action.rename && naming(item.id)}
            data-entry={item.id}
            data-drop={item.id === drop || undefined}
            ref={!activeDraft && item.id === model.selected ? current : undefined}
            aria-current={(!activeDraft && item.id === model.selected) || undefined}
            aria-expanded={item.children ? shown : undefined}
            draggable={!!movable || !!item.draggable}
            onDragStart={(e) => {
              if (movable) {
                drag.current = { path: movable };
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("application/x-beam-folder", "1");
                return;
              }
              drag.current = item.id;
              e.dataTransfer.setData("text/plain", item.title);
            }}
            onClick={(event) => {
              // Native click counts let the second click keep a preview even
              // while its command is loading. Keyboard activation is explicit.
              if (item.previewTab && item.documentId && openDocument) {
                return openDocument(item.documentId, event.detail === 1);
              }
              if (!item.children) return dispatch({ type: "sidebar_select", itemId: item.id });
              const next = new Set(expanded);
              if (shown) next.delete(item.id);
              else next.add(item.id);
              setExpanded(next);
              dispatch({ type: "sidebar_expand", itemId: item.id, expanded: !shown });
            }}
          >
            {item.badge && <small>{item.badge}</small>}
            {item.documentId && dirty?.has(item.documentId) && <i role="img" aria-label={t("Unsaved changes")} />}
          </SidebarRow>
          {!prompt?.action.rename && !prompt?.childIcon && naming(item.id)}
          {shown && item.children && <>
            {newRow(level + 1, item.id)}
            {rows(item.children, fileTree, level + 1)}
            {draftRows(level + 1, item.id)}
            {fileTree && item.workspaceFolder && files.rows(item.workspaceFolder, level + 1, attachmentEditor)}
          </>}
        </div>
      );
    });
  }
  const target = (e: EventTarget) => (e as Element).closest<HTMLElement>("[data-target]")?.dataset.target;
  function fileTarget(node: EventTarget, source?: MoveSource) {
    const el = node as Element;
    if (disabled || !(source && "path" in source ? files.canMoveFolder : files.canDrop) || el.closest("[data-file-tree=false]")) return;
    const id = el.closest<HTMLElement>("[data-workspace-target]")?.dataset.workspaceTarget;
    const folder = id ? folders.get(id) : "";
    if (folder === undefined || (source && !canMoveTo(source, folder))) return;
    return { id, folder };
  }
  function clearDrop() {
    setDrop(undefined);
    setDestination(undefined);
  }
  async function receiveFiles(source: MoveSource | DataTransfer, id: string | undefined, folder: string) {
    if ("path" in source) {
      if (!await files.moveFolder(source.path, folder)) return;
    } else if ("file" in source) void files.move(source, folder);
    else void files.copy(source, folder);
    if (id) setExpanded(old => {
      const next = new Set(old);
      for (let p: string | undefined = id; p; p = parents.get(p)) next.add(p);
      return next;
    });
  }
  function destinations(action: SidebarAction | undefined, source?: MoveSource) {
    const choices = source ? folders : targets;
    const root = model.rootLabel ?? (source ? t("Workspace root") : undefined);
    function choose(id: string, folder: string) {
      if (source) receiveFiles(source, id, folder);
      else if (action) run(action, menu?.id, id);
    }
    return <ContextMenu.SubmenuRoot key={action?.id ?? "move"}>
      <ContextMenu.SubmenuTrigger>
        <span>{action?.label ?? t("Move to")}</span>
        <ChevronRight size={14} aria-hidden />
      </ContextMenu.SubmenuTrigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="manager-positioner">
          <ContextMenu.Popup className="manager-menu row-menu sidebar-menu">
            {root && <ContextMenu.Item disabled={!!source && !canMoveTo(source, "")} onClick={() => choose("", "")}><span>{root}</span></ContextMenu.Item>}
            {[...choices].map(([id, path]) => (
              <ContextMenu.Item key={id} title={path} disabled={!!source && !canMoveTo(source, path)} onClick={() => choose(id, path)}>
                <span>{path}</span>
              </ContextMenu.Item>
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.SubmenuRoot>;
  }
  const menuFolder = menu && folders.get(menu.id);
  const parentId = menu && parents.get(menu.id);
  const parentPath = parentId && folders.get(parentId);
  const relativePath = attachment ? [attachment.folder, attachment.file.name].filter(Boolean).join("/")
    : menuFolder || (menu?.documentId && [parentPath, menu.title].filter(Boolean).join("/"));
  const copyPath = model.workspaceFiles?.copyRelativePath && relativePath &&
    <ContextMenu.Item onClick={() => void files.copyPath(relativePath.replaceAll("\\", "/"))}>
      {t("Copy Relative Path")}
    </ContextMenu.Item>;
  const titleAction = model.actions?.find(a => a.id === model.titleActionId);
  const actions = attachment ? [] : menu?.actions ?? model.actions ?? [];
  const mutations = actions.some(a => a.rename) ? actions.filter(a => a.rename || a.style === "destructive") : [];
  const moves = model.workspaceFiles ? actions.filter(a => a.chooseTarget) : [];
  const primary = actions.filter(a => !mutations.includes(a) && !moves.includes(a));
  const moveSource = attachment ? (files.canDrop && folders.size ? attachment : undefined)
    : files.canMoveFolder && menuFolder ? { path: menuFolder } : undefined;
  const hasPrimary = !!attachment || primary.length > 0;
  const hasOrganize = !!moveSource || moves.length > 0 || !!copyPath;
  const hasMutations = attachment ? files.canRename || files.canTrash : mutations.length > 0;
  function menuAction(a: SidebarAction) {
    return a.chooseTarget ? destinations(a) : (
      <ContextMenu.Item key={a.id} className={a.style === "destructive" ? "danger" : undefined} onClick={() => run(a, menu?.id)}>
        <span>{a.label}</span>
      </ContextMenu.Item>
    );
  }
  return (
    <>
    <ContextMenu.Root
      disabled={disabled}
      onOpenChange={(open, d) => {
        const node = d.event.target;
        const id = open && node instanceof Element && node.closest<HTMLElement>("[data-entry]")?.dataset.entry;
        setMenu(id ? items.get(id) : undefined);
        setAttachment(open ? files.at(node) : undefined);
      }}
    >
      <ContextMenu.Trigger
        render={
          <aside
            className="plugin-sidebar"
            aria-label={model.title}
            hidden={!visible}
            inert={disabled}
            data-drop-root={destination?.folder === "" || undefined}
            style={{ width }}
            onKeyDown={(e) => {
              if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
            }}
            onDragStart={e => {
              const file = files.at(e.target);
              if (!file || !files.canDrop) return;
              drag.current = file;
              // Only this tree knows the source. Don't put its path or contents
              // on the system drag clipboard or into an editor's text drop.
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("application/x-beam-attachment", "1");
            }}
            onDragEnd={() => {
              drag.current = undefined;
              clearDrop();
            }}
            onDragOver={(e) => {
              const source = typeof drag.current === "object" ? drag.current : undefined;
              if (source || e.dataTransfer.types.includes("Files")) {
                e.preventDefault();
                const dest = fileTarget(e.target, source);
                e.dataTransfer.dropEffect = dest ? (source ? "move" : "copy") : "none";
                setDestination(old => !dest ? undefined : old?.folder === dest.folder && old.move === !!source
                  ? old : { folder: dest.folder, move: !!source });
                setDrop(dest?.id);
              } else {
                if (!drag.current) return;
                e.preventDefault();
                setDrop(target(e.target));
              }
              const el = tree.current!;
              const rect = el.getBoundingClientRect();
              if (e.clientY < rect.top + 24) el.scrollTop -= 12;
              if (e.clientY > rect.bottom - 24) el.scrollTop += 12;
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clearDrop();
            }}
            onDrop={(e) => {
              clearDrop();
              const source = drag.current;
              drag.current = undefined;
              if (typeof source === "string") {
                e.preventDefault();
                dispatch({ type: "sidebar_drop", itemId: source, targetId: target(e.target) });
              } else if (source || e.dataTransfer.types.includes("Files")) {
                e.preventDefault();
                e.stopPropagation();
                const dest = fileTarget(e.target, source);
                if (!dest) return;
                receiveFiles(source ?? e.dataTransfer, dest.id, dest.folder);
              }
            }}
          >
            <header>
              {titleAction ? <button className="sidebar-title" onClick={() => run(titleAction)} title={titleAction.label}>
                <strong>{model.title}</strong><ChevronDown size={14}/>
              </button> : <strong>{model.title}</strong>}
              {model.actions?.filter(a => a !== titleAction).map((action) => {
                const Icon = resolveIconGlyph(action.icon ?? "plus");
                return (
                  <button
                    key={action.id}
                    className="icon-button"
                    aria-label={action.label}
                    title={action.label}
                    onClick={() => run(action)}
                  >
                    <Icon size={15} />
                  </button>
                );
              })}
            </header>
            {model.search !== undefined && (
              <input
                type="search"
                aria-label={model.title}
                value={query}
                onChange={(e) => {
                  pendingSearch.current = e.target.value;
                  setQuery(e.target.value);
                  dispatch({ type: "sidebar_search", value: e.target.value });
                }}
              />
            )}
            {files.notice}
            <div ref={tree} className="plugin-sidebar-tree">
              {!prompt?.childIcon && naming()}
              {model.sections.map((section) => (
                <section key={section.id} data-file-tree={section.id === model.workspaceFiles?.sectionId}>
                  {section.title && <strong>{section.title}</strong>}
                  {section.id === model.workspaceFiles?.sectionId && newRow(0)}
                  {rows(section.items, section.id === model.workspaceFiles?.sectionId)}
                  {draftRows(0, undefined, section.id)}
                  {section.id === model.workspaceFiles?.sectionId && files.rows("", 0, attachmentEditor)}
                </section>
              ))}
            </div>
            {destination && <div role="status" className="plugin-sidebar-destination">
              {t(destination.move ? "Drop to move into {0}" : "Drop to copy into {0}",
                destination.folder || model.rootLabel || t("Workspace root"))}
            </div>}
            <div
              role="separator"
              tabIndex={0}
              aria-label={t("Resize sidebar")}
              aria-orientation="vertical"
              aria-valuenow={width}
              aria-valuemin={160}
              aria-valuemax={360}
              onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  setWidth(clamp(e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left));
              }}
              onDoubleClick={() => setWidth(220)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight")
                  setWidth(clamp(width + (e.key === "ArrowLeft" ? -10 : 10)));
              }}
            />
          </aside>
        }
      />
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="manager-positioner" collisionPadding={6}>
          <ContextMenu.Popup
            className="manager-menu row-menu sidebar-menu"
            onKeyDown={(e) => {
              if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
            }}
          >
            {attachment ? <>
              {attachment.image && files.imageTabs && <ContextMenu.Item onClick={() => void files.showImage(attachment.folder, attachment.file.name, false)}>
                {t("Open")}
              </ContextMenu.Item>}
              {attachment.image && <ContextMenu.Item onClick={() => void files.showImage(attachment.folder, attachment.file.name)}>
                {t("Preview")}
              </ContextMenu.Item>}
              <ContextMenu.Item onClick={() => void files.reveal(attachment)}>{files.revealLabel}</ContextMenu.Item>
            </> : primary.map(menuAction)}
            {hasPrimary && hasOrganize && <ContextMenu.Separator className="row-menu-divider" />}
            {moves.map(menuAction)}
            {moveSource && destinations(undefined, moveSource)}
            {copyPath}
            {hasMutations && (hasPrimary || hasOrganize) && <ContextMenu.Separator className="row-menu-divider" />}
            {attachment ? <>
              {files.canRename && <ContextMenu.Item onClick={() => renameAttachment(attachment)}>
                {t("Rename")}
              </ContextMenu.Item>}
              {files.canTrash && <ContextMenu.Item className="danger" onClick={() => setPending({
                attachment, confirmation: {
                  title: t("Move to Trash?"),
                  description: [attachment.folder, attachment.file.name].filter(Boolean).join("/"),
                  confirmLabel: t("Move to Trash"),
                },
              })}>
                {t("Move to Trash")}
              </ContextMenu.Item>}
            </> : mutations.map(menuAction)}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
    {pending && <ConfirmDialog {...pending.confirmation} initialFocus="cancel"
      onCancel={() => setPending(undefined)}
      onConfirm={() => {
        setPending(undefined);
        if ("attachment" in pending) void files.trash(pending.attachment);
        else dispatch({ type: "sidebar_action", actionId: pending.actionId, itemId: pending.itemId,
          confirmed: true, value: pending.confirmation.value });
      }} />}
    {files.dialog}
    </>
  );
}

// Editor renders are frequent. An unchanged immutable sidebar and dirty set
// need no tree reconciliation when the user types in the document.
export const PluginSidebar = memo(SidebarView, (a, b) =>
  a.storageKey === b.storageKey && a.model === b.model && a.visible === b.visible && a.bundle === b.bundle &&
  a.disabled === b.disabled && a.dispatch === b.dispatch && a.openDocument === b.openDocument &&
  a.openDraft === b.openDraft && a.drafts?.length === b.drafts?.length &&
  (!a.drafts || a.drafts.every((d, i) => {
    const other = b.drafts![i];
    return d.key === other.key && d.parentId === other.parentId && d.sectionId === other.sectionId &&
      d.active === other.active && d.title === other.title && d.path === other.path;
  })) &&
  a.dirty?.size === b.dirty?.size &&
  (!a.dirty || [...a.dirty].every(id => b.dirty?.has(id)))
);

export function InlineSidebar({ model, pluginId, bundle, dispatch }: Pick<Props, "model" | "bundle" | "dispatch"> & { pluginId: string }) {
  const key = sidebarKey(pluginId, model.id);
  const ref = useRef<HTMLButtonElement>(null);
  const [compact, setCompact] = useState(true);
  const [overlay, setOverlay] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(key + ":collapsed") === "true");
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setCompact(entry.borderBoxSize[0].inlineSize < 680));
    observer.observe(ref.current!.parentElement!);
    return () => observer.disconnect();
  }, []);
  const visible = compact ? overlay : !collapsed;
  const send = useCallback<Props["dispatch"]>((event, reply) => {
    if (event.type === "sidebar_select") setOverlay(false);
    return dispatch(event, reply);
  }, [dispatch]);
  useEffect(() => {
    if (!compact || !overlay) return;
    const close = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !(e.target instanceof Element && e.target.closest(".plugin-sidebar input,[role=menu],[role=dialog],[role=alertdialog]"))
      ) {
        e.stopPropagation();
        e.preventDefault();
        setOverlay(false);
      }
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [overlay, compact]);
  return (
    <>
      <button
        ref={ref}
        className="icon-button inline-sidebar-toggle"
        aria-label={t("Toggle sidebar")}
        aria-pressed={visible}
        onClick={() => {
          if (compact) setOverlay(!overlay);
          else {
            setCollapsed(!collapsed);
            localStorage.setItem(key + ":collapsed", String(!collapsed));
          }
        }}
      >
        <PanelLeft size={16} />
      </button>
      {compact && visible && <div className="inline-sidebar-shade" onPointerDown={() => setOverlay(false)} />}
      <PluginSidebar
        model={model}
        bundle={bundle}
        storageKey={key}
        visible={visible}
        dispatch={send}
      />
    </>
  );
}
