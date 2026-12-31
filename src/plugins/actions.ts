import { shortcuts, type ActionItem, type ListItem, type PluginView } from "@beam/plugin-sdk";
import { ArrowUpRight } from "lucide-react";
import type { ActionPanelEntry } from "../ActionPanel";
import { resolveIconGlyph } from "../PluginIcon";
import { matchesShortcut } from "../shortcuts";

export interface ViewAction {
  action: ActionItem;
  itemId?: string;
  itemIds?: string[];
}

export function hasSelectableRows(view: PluginView) {
  return view.kind === "list" || view.kind === "grid" || view.kind === "table" || view.kind === "calendar";
}

export function resolveActions(view: PluginView | null, item?: ListItem, batch?: ViewAction[]): {
  activePrimaryAction?: ViewAction;
  availableActions: ViewAction[];
  footerAction?: ActionItem;
  iconAction?: ActionItem;
} {
  if (batch) return { availableActions: batch, activePrimaryAction: batch.find(entry => entry.action.style !== "destructive") };
  if (!view) return { availableActions: [] };
  const row = hasSelectableRows(view) ? item : undefined;
  const activePrimaryAction = primaryAction(view, row);
  const byId = new Map<string, ViewAction>();
  // Local actions take precedence when a view and a row declare the same ID.
  for (const action of [...(row?.actions ?? []), ...(view.actions ?? [])]) {
    if (view.kind === "form" && action.id === view.submitActionId) continue;
    if (!byId.has(action.id)) byId.set(action.id, { action, itemId: row?.id });
  }
  const availableActions = [...byId.values()];
  if (activePrimaryAction && !byId.has(activePrimaryAction.action.id)) {
    availableActions.unshift(activePrimaryAction);
    byId.set(activePrimaryAction.action.id, activePrimaryAction);
  }
  availableActions.sort((left, right) => (left.action.group ?? 0) - (right.action.group ?? 0));
  const [footerAction, iconAction] = view.kind === "form"
    ? view.footerActionIds?.map(id => id ? byId.get(id)?.action : undefined) ?? [] : [];
  return { activePrimaryAction, availableActions, footerAction, iconAction };
}

export function primaryAction(view: PluginView, item?: ListItem): ViewAction | undefined {
  if (view.kind === "form") {
    const submit = view.actions?.find((action) => action.id === view.submitActionId);
    const keybinding = view.editor || submit?.keybinding === shortcuts.save ? shortcuts.save
      : view.layout === "composer" && submit?.keybinding === "Enter" ? "Enter" : shortcuts.submit;
    return { action: { ...submit, id: view.submitActionId, label: view.submitLabel, keybinding } };
  }
  const row = hasSelectableRows(view) ? item : undefined;
  const action = row?.primaryAction ?? row?.actions?.[0] ?? view.primaryAction ??
    (view.kind === "detail" ? view.actions?.[0] : undefined);
  if (action) return { action, itemId: row?.id };
  return undefined;
}

export function boundAction(event: Parameters<typeof matchesShortcut>[0], actions: ViewAction[]) {
  return actions.find(({ action }) => matchesShortcut(event, action.keybinding));
}

export function toPanelEntry(action: ActionItem, run: () => void): ActionPanelEntry {
  return {
    id: action.id,
    label: action.label,
    group: action.group ?? 0,
    shortcut: action.shortcut,
    keybinding: action.keybinding,
    icon: action.icon ? resolveIconGlyph(action.icon) : ArrowUpRight,
    destructive: action.style === "destructive",
    run,
  };
}
