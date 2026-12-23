import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ignoreKey, useFocusRecovery, type LauncherKey } from "./useLauncherFocus";
import type { ArrowUpRight } from "lucide-react";
import { actionKeys, canRunActionShortcut, isEmptyBackspace, matchesShortcut, previewShortcut } from "./shortcuts";

export interface ActionPanelEntry {
  id: string;
  label: string;
  group: number;
  shortcut?: string[];
  keybinding?: string;
  icon: typeof ArrowUpRight;
  destructive?: boolean;
  run: () => void;
}

export function ActionPanel({
  title,
  actions,
  actionsShortcut,
  compact = false,
  triggerRef,
  onClose,
}: {
  title: string;
  actions: ActionPanelEntry[];
  actionsShortcut: string;
  compact?: boolean;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [index, setIndex] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLButtonElement>(null);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((action) => action.label.toLowerCase().includes(q));
  }, [actions, filter]);

  const safeIndex = filtered.length ? Math.min(index, filtered.length - 1) : 0;

  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: "nearest" });
  }, [safeIndex, filter, filtered.length]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (
        panelRef.current &&
        target &&
        !panelRef.current.contains(target) &&
        !triggerRef?.current?.contains(target)
      ) {
        onClose();
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [onClose, triggerRef]);

  useFocusRecovery(true, () => inputRef.current, handleKeyDown);

  function handleKeyDown(event: LauncherKey) {
    if (ignoreKey(event)) return;
    if (event.key === "Escape" || isEmptyBackspace(event, filter) || matchesShortcut(event, actionsShortcut)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onClose();
      return;
    }
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    if (matchesShortcut(event, previewShortcut) || canRunActionShortcut(event, inputRef.current)) {
      const action = actions.find(({ keybinding }) => matchesShortcut(event, keybinding));
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) action.run();
        return;
      }
    }
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      event.stopPropagation();
      if (filtered.length) setIndex((i) => (i + 1) % filtered.length);
      return;
    }
    if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      event.stopPropagation();
      if (filtered.length) setIndex((i) => (i - 1 + filtered.length) % filtered.length);
      return;
    }
    if (event.key === "Enter" && !modified && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) filtered[safeIndex]?.run();
    }
  }

  return (
    <div
      ref={panelRef}
      className="action-panel" data-compact={compact || undefined}
      role="dialog"
      aria-label="Actions"
      onKeyDown={handleKeyDown}
    >
      {!compact && <div className="action-panel-header" title={title}>
        {title}
      </div>}
      <div className="action-panel-list" role="menu">
        {filtered.length > 0 ? (
          filtered.map((action, idx) => {
            const Icon = action.icon;
            const prev = filtered[idx - 1];
            const showDivider = prev && prev.group !== action.group;
            const active = idx === safeIndex;
            const shortcut = actionKeys(action);
            return (
              <Fragment key={`${action.id}-${idx}`}>
                {showDivider && <div className="action-panel-divider" role="separator" />}
                <button
                  ref={active ? activeItemRef : undefined}
                  type="button"
                  role="menuitem"
                  className={
                    "action-panel-item" +
                    (active ? " is-active" : "") +
                    (action.destructive ? " is-destructive" : "")
                  }
                  onFocus={() => setIndex(idx)}
                  onMouseMove={() => setIndex(idx)}
                  onClick={() => action.run()}
                >
                  <Icon size={15} aria-hidden="true" />
                  <span className="action-panel-label">{action.label}</span>
                  {!!shortcut?.length && (
                    <span className="action-panel-keys">
                      {shortcut.map((part, keyIdx) => (
                        <kbd key={keyIdx}>{part}</kbd>
                      ))}
                    </span>
                  )}
                </button>
              </Fragment>
            );
          })
        ) : (
          <div className="action-panel-empty">No matching actions</div>
        )}
      </div>
      {/* Keep type-to-filter available without a permanent field in short menus. */}
      <div className={compact && actions.length <= 4 && !filter ? "sr-only" : "action-panel-search"}>
        <input
          ref={inputRef}
          type="text"
          value={filter}
          placeholder="Search for actions…"
          aria-label="Search for actions"
          onChange={(event) => {
            setFilter(event.target.value);
            setIndex(0);
          }}
        />
      </div>
    </div>
  );
}
