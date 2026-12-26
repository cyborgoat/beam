import { t } from "../i18n.ts";
import { ContextMenu } from "@base-ui/react/context-menu";
import { Fragment, useEffect, useState, type ReactElement } from "react";
import type { ActionPanelEntry } from "../ActionPanel";
import { actionKeys } from "../shortcuts";
import "./rowMenu.css";

// Delegate to the row under the pointer. Large lists share one portal and trigger.
export function RowMenu({ children, actions, select, disabled, generation }: {
  children: ReactElement;
  actions: (id: string) => ActionPanelEntry[];
  select?: (id: string) => void;
  disabled?: boolean;
  generation?: string | number;
}) {
  const [target, setTarget] = useState<{ id: string; generation: string | number }>();
  const entries = target && !disabled && target.generation === generation ? actions(target.id) : [];
  const open = entries.length > 0;
  useEffect(() => {
    if (!open) { setTarget(undefined); return; }
    const close = () => setTarget(undefined);
    window.addEventListener("blur", close);
    return () => window.removeEventListener("blur", close);
  }, [open]);
  if (generation === undefined) return children;
  return <ContextMenu.Root disabled={disabled} open={open} onOpenChange={(next, details) => {
    if (!next) return setTarget(undefined);
    const source = details.event.target;
    const id = source instanceof Element && source.closest<HTMLElement>("[data-list-id]")?.dataset.listId;
    if (!id || !actions(id).length) return details.cancel();
    select?.(id);
    setTarget({ id, generation });
  }}>
    <ContextMenu.Trigger render={children} onContextMenu={event => {
      if (!(event.target as Element).closest("[data-list-id]")) event.preventBaseUIHandler();
    }} />
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="manager-positioner" collisionPadding={6}>
        <ContextMenu.Popup className="manager-menu row-menu" aria-label={t("Item actions")}
          onKeyDown={event => event.stopPropagation()}>
          {entries.map((entry, i) => {
            const Icon = entry.icon;
            const keys = actionKeys(entry);
            return <Fragment key={entry.id}>
              {i > 0 && entry.group !== entries[i - 1].group && <ContextMenu.Separator className="row-menu-divider" />}
              <ContextMenu.Item className={entry.destructive ? "danger" : undefined} onClick={entry.run}>
                <Icon size={14} aria-hidden /><span>{entry.label}</span>
                {keys && <kbd>{keys.join(" ")}</kbd>}
              </ContextMenu.Item>
            </Fragment>;
          })}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}
