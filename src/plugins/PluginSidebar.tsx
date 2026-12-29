import { ContextMenu } from "@base-ui/react/context-menu";
import { ChevronRight, PanelLeft } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState, useMemo, type ReactNode } from "react";
import type { Sidebar, SidebarAction, SidebarItem, SidebarEvent } from "@beam/plugin-sdk";
import type { DraftRow } from "./editorTabs";
import type { PluginBundle } from "../bindings";
import { useWorkspaceFiles, type Attachment } from "./WorkspaceFiles";
import { resolveIconGlyph } from "../pluginGlyphs";
import { t } from "../i18n";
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

type Prompt = { itemId?: string; action: SidebarAction };
type PendingAction = {
  confirmation: NonNullable<SidebarAction["confirmation"]>;
} & ({ actionId: string; itemId?: string } | { attachment: Attachment });

function SidebarPrompt({ prompt, dispatch, close }: { prompt: Prompt; dispatch: Props["dispatch"]; close(): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Focus after the context menu returns focus to its trigger.
    const frame = requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [prompt]);
  useEffect(() => {
    if (error) input.current?.focus();
  }, [error]);
  const { itemId, action } = prompt;
  return (
    <div className="plugin-sidebar-prompt">
      <input
        ref={input}
        defaultValue={action.promptValue}
        placeholder={action.prompt}
        aria-label={action.prompt}
        aria-invalid={!!error || undefined}
        readOnly={busy}
        onChange={() => setError(undefined)}
        onBlur={() => { if (!busy && !error) close(); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (busy || e.nativeEvent.isComposing || e.repeat) return;
          if (e.key === "Escape") { e.preventDefault(); close(); }
          if (e.key !== "Enter") return;
          e.preventDefault();
          setBusy(true);
          const value = e.currentTarget.value.trim();
          const sent = dispatch({ type: "sidebar_action", actionId: action.id, itemId, value }, message => {
            if (!message) return close();
            setBusy(false);
            setError(message);
          });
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
  const drag = useRef<string | Attachment>(undefined);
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
      setPrompt({ action, itemId });
      return;
    }
    dispatch({ type: "sidebar_action", actionId: action.id, itemId, value });
  }
  function naming(itemId?: string) {
    if (!prompt || prompt.itemId !== itemId) return;
    return <SidebarPrompt key={prompt.action.id} prompt={prompt} dispatch={dispatch}
      close={() => setPrompt(old => old === prompt ? undefined : old)} />;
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
      return (
        <div key={item.id} data-target={item.dropTarget ? item.id : undefined}
          data-workspace-target={fileTree && item.workspaceFolder ? item.id : undefined}>
          <button
            type="button"
            data-entry={item.id}
            data-drop={item.id === drop || undefined}
            ref={!activeDraft && item.id === model.selected ? current : undefined}
            aria-current={(!activeDraft && item.id === model.selected) || undefined}
            className="plugin-sidebar-row"
            style={{ paddingLeft: 8 + level * 14 }}
            aria-expanded={item.children ? shown : undefined}
            draggable={!!item.draggable}
            onDragStart={(e) => {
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
            {item.children && <ChevronRight size={13} />}
            <Icon size={15} />
            <span>{item.title}</span>
            {item.badge && <small>{item.badge}</small>}
            {item.documentId && dirty?.has(item.documentId) && <i role="img" aria-label={t("Unsaved changes")} />}
          </button>
          {naming(item.id)}
          {shown && item.children && <>
            {rows(item.children, fileTree, level + 1)}
            {draftRows(level + 1, item.id)}
            {fileTree && item.workspaceFolder && files.rows(item.workspaceFolder, level + 1)}
          </>}
        </div>
      );
    });
  }
  const target = (e: EventTarget) => (e as Element).closest<HTMLElement>("[data-target]")?.dataset.target;
  function fileTarget(node: EventTarget, source?: Attachment) {
    const el = node as Element;
    if (disabled || !files.canDrop || el.closest("[data-file-tree=false]")) return;
    const id = el.closest<HTMLElement>("[data-workspace-target]")?.dataset.workspaceTarget;
    const folder = id ? folders.get(id) : "";
    if (folder === undefined || source?.folder === folder) return;
    return { id, folder };
  }
  function clearDrop() {
    setDrop(undefined);
    setDestination(undefined);
  }
  function receiveFiles(source: Attachment | DataTransfer, id: string | undefined, folder: string) {
    if (id) setExpanded(old => new Set(old).add(id));
    if ("file" in source) void files.move(source, folder);
    else void files.copy(source, folder);
  }
  function destinations(action: SidebarAction | undefined, source?: Attachment) {
    const choices = source ? folders : targets;
    const root = model.rootLabel ?? (source ? t("Workspace root") : undefined);
    function choose(id: string, folder: string) {
      if (source) receiveFiles(source, id, folder);
      else if (action) run(action, menu?.id, id);
    }
    return <ContextMenu.SubmenuRoot key={action?.id ?? "move"}>
      <ContextMenu.SubmenuTrigger>
        {action?.label ?? t("Move to")}
        <ChevronRight size={13} />
      </ContextMenu.SubmenuTrigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="manager-positioner">
          <ContextMenu.Popup className="manager-menu row-menu">
            {root && <ContextMenu.Item disabled={source?.folder === ""} onClick={() => choose("", "")}>{root}</ContextMenu.Item>}
            {[...choices].map(([id, path]) => (
              <ContextMenu.Item key={id} disabled={source?.folder === path} onClick={() => choose(id, path)}>
                {path}
              </ContextMenu.Item>
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.SubmenuRoot>;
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
              <strong>{model.title}</strong>
              {model.actions?.map((action) => {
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
              {naming()}
              {model.sections.map((section) => (
                <section key={section.id} data-file-tree={section.id === model.workspaceFiles?.sectionId}>
                  {section.title && <strong>{section.title}</strong>}
                  {rows(section.items, section.id === model.workspaceFiles?.sectionId)}
                  {draftRows(0, undefined, section.id)}
                  {section.id === model.workspaceFiles?.sectionId && files.rows("", 0)}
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
            className="manager-menu row-menu"
            onKeyDown={(e) => {
              if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
            }}
          >
            {attachment ? <>
              {files.canDrop && folders.size > 0 && destinations(undefined, attachment)}
              <ContextMenu.Item onClick={() => void files.reveal(attachment)}>{files.revealLabel}</ContextMenu.Item>
              {files.canTrash && <ContextMenu.Item className="danger" onClick={() => setPending({
                attachment, confirmation: {
                  title: t("Move to Trash?"),
                  description: [attachment.folder, attachment.file.name].filter(Boolean).join("/"),
                  confirmLabel: t("Move to Trash"),
                },
              })}>
                {t("Move to Trash")}
              </ContextMenu.Item>}
            </> : (menu?.actions ?? model.actions)?.map((a) =>
              a.chooseTarget ? destinations(a) : (
                <ContextMenu.Item key={a.id} className={a.style === "destructive" ? "danger" : undefined} onClick={() => run(a, menu?.id)}>
                  {a.label}
                </ContextMenu.Item>
              ),
            )}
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
