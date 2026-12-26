import { t } from "./i18n.ts";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ignoreKey, useFocusRecovery, type LauncherKey } from "./useLauncherFocus";
import { Pin, type ArrowUpRight } from "lucide-react";
import type { WidgetControl } from "./bindings";
import "./ui/controls.css";
import { actionKeys, canRunActionShortcut, isEmptyBackspace, matchesShortcut, previewShortcut, runBoundAction } from "./shortcuts";

export interface ActionPanelEntry {
  id: string;
  label: string;
  group: number;
  shortcut?: string[];
  keybinding?: string;
  icon: typeof ArrowUpRight;
  destructive?: boolean;
  widget?: WidgetControl;
  run: () => void;
}

interface PanelRow extends ActionPanelEntry {
  pin?: ActionPanelEntry;
}

// Keep the two commands independently searchable. A launcher result may
// already have promoted either one to the primary action.
export function panelRows(actions: ActionPanelEntry[], filter: string): PanelRow[] {
  const q = filter.trim().toLowerCase();
  const rows: PanelRow[] = [];
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    const card = action.widget;
    const next = actions[i + 1];
    if (card && action.id === card.visibility_id && next?.id === card.pin_id &&
        (card.title + " Widgets " + t("Widgets")).toLowerCase().includes(q)) {
      rows.push({ ...action, pin: next });
      i++;
    } else if (action.label.toLowerCase().includes(q)) {
      rows.push(action);
    }
  }
  return rows;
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
  const [index, select] = useState(0);
  const [pinSelected, setPinSelected] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLButtonElement>(null);

  const filtered = useMemo(() => panelRows(actions, filter), [actions, filter]);

  const safeIndex = filtered.length ? Math.min(index, filtered.length - 1) : 0;
  const current = filtered[safeIndex];
  function setIndex(next: number, pin = false) {
    select(next);
    setPinSelected(pin);
  }

  function run(action: ActionPanelEntry) {
    if (action.widget) inputRef.current?.focus({ preventScroll: true });
    action.run();
  }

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
    if ((matchesShortcut(event, previewShortcut) || canRunActionShortcut(event, inputRef.current))
        && runBoundAction(event, actions)) return;
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      event.stopPropagation();
      if (filtered.length) setIndex((safeIndex + 1) % filtered.length);
      return;
    }
    if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      event.stopPropagation();
      if (filtered.length) setIndex((safeIndex - 1 + filtered.length) % filtered.length);
      return;
    }
    if (!filter && current?.pin && !modified && !event.shiftKey &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      event.stopPropagation();
      setPinSelected(event.key === "ArrowRight");
      return;
    }
    if (event.key === "Enter" && !modified && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && current) run(pinSelected && current.pin ? current.pin : current);
    }
  }

  return (
    <div
      ref={panelRef}
      className="action-panel" data-compact={compact || undefined}
      role="dialog"
      aria-label={t("Actions")}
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
            const { widget, pin } = action;
            if (widget && pin) {
              return <Fragment key={action.id}>
                {!prev?.pin && <>
                  {showDivider && <div className="action-panel-divider" role="separator" />}
                  <div className="action-widget-heading">{t("Widgets")}</div>
                </>}
                <div className="action-widget" role="group" aria-label={widget.title}>
                  <button type="button" role="menuitemcheckbox" aria-checked={widget.visible}
                    title={action.label} aria-label={action.label}
                    ref={active && !pinSelected ? activeItemRef : undefined}
                    className={"action-panel-item" + (active && !pinSelected ? " is-active" : "")}
                    onFocus={() => setIndex(idx)} onMouseMove={() => setIndex(idx)} onClick={() => run(action)}>
                    <span className="action-panel-label">{widget.title}</span>
                    <span aria-hidden="true" className="ui-switch" data-checked={widget.visible || undefined}>
                      <span className="ui-switch-thumb" />
                    </span>
                  </button>
                  <button type="button" role="menuitemcheckbox" aria-checked={widget.visible && widget.pinned}
                    title={pin.label} aria-label={pin.label}
                    ref={active && pinSelected ? activeItemRef : undefined}
                    className={"action-panel-item action-widget-pin" + (active && pinSelected ? " is-active" : "")}
                    onFocus={() => setIndex(idx, true)} onMouseMove={() => setIndex(idx, true)} onClick={() => run(pin)}>
                    <Pin size={14} aria-hidden="true" />
                  </button>
                </div>
              </Fragment>;
            }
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
                  onClick={() => run(action)}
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
          <div className="action-panel-empty">{t("No matching actions")}</div>
        )}
      </div>
      {/* Keep type-to-filter available without a permanent field in short menus. */}
      <div className={compact && filtered.length <= 4 && !filter ? "sr-only" : "action-panel-search"}>
        <input
          ref={inputRef}
          type="text"
          value={filter}
          placeholder={t("Search for actions…")}
          aria-label={t("Search for actions")}
          onChange={(event) => {
            setFilter(event.target.value);
            setIndex(0);
          }}
        />
      </div>
    </div>
  );
}
