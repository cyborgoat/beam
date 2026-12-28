import { ContextMenu } from "@base-ui/react/context-menu";
import { ChevronRight, PanelLeft } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState, useMemo, type ReactNode } from "react";
import type { Sidebar, SidebarAction, SidebarItem, SidebarEvent } from "@beam/plugin-sdk";
import { resolveIconGlyph } from "../pluginGlyphs";
import { t } from "../i18n";
import "../ui/rowMenu.css";
import "./sidebar.css";

export const sidebarKey = (plugin: string, id: string) => "sidebar:" + JSON.stringify([plugin, id]);
const clamp = (n: number) => Math.min(360, Math.max(160, n));
type Props = {
  storageKey: string;
  model: Sidebar;
  visible: boolean;
  disabled?: boolean;
  dirty?: Set<string>;
  dispatch(event: SidebarEvent): void;
  openDocument?(documentId: string, preview: boolean): void;
};

function SidebarView({ storageKey: key, model, visible, disabled, dirty, dispatch, openDocument }: Props) {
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
  const [prompt, setPrompt] = useState<{ itemId?: string; action: SidebarAction }>();
  const [drop, setDrop] = useState<string>();
  const drag = useRef<string>(undefined);
  const current = useRef<HTMLButtonElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const { items, parents, targets } = useMemo(() => {
    const items = new Map<string, SidebarItem>();
    const parents = new Map<string, string>();
    const targets = new Map<string, string>();
    function visit(rows: SidebarItem[], parent?: string, path = "") {
      for (const item of rows) {
        items.set(item.id, item);
        if (parent) parents.set(item.id, parent);
        if (item.dropTarget) targets.set(item.id, path + item.title);
        if (item.children) visit(item.children, item.id, path + item.title + "/");
      }
    }
    for (const section of model.sections) visit(section.items);
    return { items, parents, targets };
  }, [model]);
  useEffect(() => {
    localStorage.setItem(key + ":width", String(width));
  }, [key, width]);
  useEffect(() => {
    localStorage.setItem(key + ":expanded", JSON.stringify([...expanded]));
  }, [key, expanded]);
  useEffect(() => {
    if (!visible || !model.selected) return;
    const id = model.selected;
    setExpanded((old) => {
      const next = new Set(old);
      for (let p = parents.get(id); p; p = parents.get(p)) next.add(p);
      return next;
    });
    const frame = requestAnimationFrame(() => current.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [visible, model.selected, parents]);
  useEffect(() => {
    if (!drop || expanded.has(drop)) return;
    const timer = setTimeout(() => setExpanded((old) => new Set(old).add(drop)), 600);
    return () => clearTimeout(timer);
  }, [drop, expanded]);
  function run(action: SidebarAction, itemId?: string, value?: string) {
    if (action.prompt && !value) {
      setPrompt({ action, itemId });
      return;
    }
    dispatch({ type: "sidebar_action", actionId: action.id, itemId, value });
  }
  function naming(itemId?: string) {
    if (!prompt || prompt.itemId !== itemId) return;
    return (
      <div className="plugin-sidebar-row">
        <input
          autoFocus
          placeholder={prompt.action.prompt}
          aria-label={prompt.action.prompt}
          onBlur={() => setPrompt(undefined)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") setPrompt(undefined);
            const value = e.currentTarget.value.trim();
            if (e.key === "Enter" && value) {
              setPrompt(undefined);
              run(prompt.action, itemId, value);
            }
          }}
        />
      </div>
    );
  }
  function rows(entries: SidebarItem[], level = 0): ReactNode {
    return entries.map((item) => {
      const Icon = resolveIconGlyph(item.icon ?? (item.children ? "folder" : "file"));
      const shown = expanded.has(item.id);
      return (
        <div key={item.id} data-target={item.dropTarget ? item.id : undefined}>
          <button
            type="button"
            data-entry={item.id}
            data-drop={item.id === drop || undefined}
            ref={item.id === model.selected ? current : undefined}
            aria-current={item.id === model.selected || undefined}
            className="plugin-sidebar-row"
            style={{ paddingLeft: 8 + level * 14 }}
            aria-expanded={item.children ? shown : undefined}
            draggable={!!item.draggable}
            onDragStart={(e) => {
              drag.current = item.id;
              e.dataTransfer.setData("text/plain", item.title);
            }}
            onDragEnd={() => {
              drag.current = undefined;
              setDrop(undefined);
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
          {shown && item.children && rows(item.children, level + 1)}
        </div>
      );
    });
  }
  const target = (e: EventTarget) => (e as Element).closest<HTMLElement>("[data-target]")?.dataset.target;
  return (
    <ContextMenu.Root
      disabled={disabled}
      onOpenChange={(open, d) => {
        const node = d.event.target;
        const id = open && node instanceof Element && node.closest<HTMLElement>("[data-entry]")?.dataset.entry;
        setMenu(id ? items.get(id) : undefined);
      }}
    >
      <ContextMenu.Trigger
        render={
          <aside
            className="plugin-sidebar"
            aria-label={model.title}
            hidden={!visible}
            inert={disabled}
            style={{ width }}
            onKeyDown={(e) => {
              if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
            }}
            onDragOver={(e) => {
              if (!drag.current) return;
              e.preventDefault();
              setDrop(target(e.target));
              const el = tree.current!;
              const rect = el.getBoundingClientRect();
              if (e.clientY < rect.top + 24) el.scrollTop -= 12;
              if (e.clientY > rect.bottom - 24) el.scrollTop += 12;
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined);
            }}
            onDrop={(e) => {
              if (!drag.current) return;
              e.preventDefault();
              dispatch({ type: "sidebar_drop", itemId: drag.current, targetId: target(e.target) });
              drag.current = undefined;
              setDrop(undefined);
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
            <div ref={tree} className="plugin-sidebar-tree">
              {naming()}
              {model.sections.map((section) => (
                <section key={section.id}>
                  {section.title && <strong>{section.title}</strong>}
                  {rows(section.items)}
                </section>
              ))}
            </div>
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
            {(menu?.actions ?? model.actions)?.map((a) =>
              a.chooseTarget ? (
                <ContextMenu.SubmenuRoot key={a.id}>
                  <ContextMenu.SubmenuTrigger>
                    {a.label}
                    <ChevronRight size={13} />
                  </ContextMenu.SubmenuTrigger>
                  <ContextMenu.Portal>
                    <ContextMenu.Positioner className="manager-positioner">
                      <ContextMenu.Popup className="manager-menu row-menu">
                        {model.rootLabel && (
                          <ContextMenu.Item onClick={() => run(a, menu?.id, "")}>{model.rootLabel}</ContextMenu.Item>
                        )}
                        {[...targets].map(([id, label]) => (
                          <ContextMenu.Item key={id} onClick={() => run(a, menu?.id, id)}>
                            {label}
                          </ContextMenu.Item>
                        ))}
                      </ContextMenu.Popup>
                    </ContextMenu.Positioner>
                  </ContextMenu.Portal>
                </ContextMenu.SubmenuRoot>
              ) : (
                <ContextMenu.Item key={a.id} onClick={() => run(a, menu?.id)}>
                  {a.label}
                </ContextMenu.Item>
              ),
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

// Editor renders are frequent. An unchanged immutable sidebar and dirty set
// need no tree reconciliation when the user types in the document.
export const PluginSidebar = memo(SidebarView, (a, b) =>
  a.storageKey === b.storageKey && a.model === b.model && a.visible === b.visible &&
  a.disabled === b.disabled && a.dispatch === b.dispatch && a.openDocument === b.openDocument &&
  a.dirty?.size === b.dirty?.size &&
  (!a.dirty || [...a.dirty].every(id => b.dirty?.has(id)))
);

export function InlineSidebar({ model, pluginId, dispatch }: Pick<Props, "model" | "dispatch"> & { pluginId: string }) {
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
  const send = useCallback((event: SidebarEvent) => {
    if (event.type === "sidebar_select") setOverlay(false);
    dispatch(event);
  }, [dispatch]);
  useEffect(() => {
    if (!compact || !overlay) return;
    const close = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !(e.target instanceof Element && e.target.closest(".plugin-sidebar input,[role=menu]"))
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
        storageKey={key}
        visible={visible}
        dispatch={send}
      />
    </>
  );
}
