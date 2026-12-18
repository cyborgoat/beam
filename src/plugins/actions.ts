import { shortcuts, type ActionItem, type ListItem, type PluginView } from "@beam/plugin-sdk";
import { ArrowUpRight } from "lucide-react";
import type { ActionPanelEntry } from "../ActionPanel";
import { resolveIconGlyph } from "../PluginIcon";
import { formatShortcutParts, matchesShortcut } from "../shortcuts";

export interface ViewAction {
  action: ActionItem;
  itemId?: string;
}

function legacyKeybinding(action: ActionItem): string | undefined {
  if (action.keybinding) return undefined;
  if (action.shortcut?.includes("N") || action.id.endsWith(".new")) return shortcuts.new;
  if (action.shortcut?.includes("E") || action.id.endsWith(".edit")) return shortcuts.edit;
  return undefined;
}

export function actionKeys(action: ActionItem): string[] | undefined {
  return action.keybinding ? formatShortcutParts(action.keybinding) : action.shortcut;
}

export function hasSelectableRows(view: PluginView) {
  return view.kind === "list" || view.kind === "grid" || view.kind === "table" || view.kind === "calendar";
}

export function resolveActions(view: PluginView, item?: ListItem): ViewAction[] {
  const row = hasSelectableRows(view) ? item : undefined;
  const rowActions = row?.actions ?? [];
  const primary = primaryAction(view, row);
  const globalActions = (view.actions ?? []).filter((action) =>
    !rowActions.some((local) => local.id === action.id) && !(view.kind === "form" && action.id === view.submitActionId));
  const actions: ViewAction[] = [
    ...rowActions.map((action) => ({ action, itemId: row?.id })),
    ...globalActions.map((action) => ({ action, itemId: row?.id })),
  ];

  if (primary && !actions.some(({ action }) => action.id === primary.action.id)) {
    actions.unshift(primary);
  }
  return actions.sort((left, right) => (left.action.group ?? 0) - (right.action.group ?? 0));
}

export function primaryAction(view: PluginView, item?: ListItem): ViewAction | undefined {
  if (view.kind === "form") {
    const submit = view.actions?.find((action) => action.id === view.submitActionId);
    const keybinding = view.editor || submit?.keybinding === shortcuts.save ? shortcuts.save : shortcuts.submit;
    return { action: { ...submit, id: view.submitActionId, label: view.submitLabel, keybinding } };
  }
  const row = hasSelectableRows(view) ? item : undefined;
  const action = row?.primaryAction ?? row?.actions?.[0] ?? view.primaryAction ??
    (view.kind === "detail" ? view.actions?.[0] : undefined);
  if (action) return { action, itemId: row?.id };
  return undefined;
}

export function boundAction(event: Parameters<typeof matchesShortcut>[0], actions: ViewAction[]) {
  const match = actions.find(({ action }) => matchesShortcut(event, action.keybinding));
  if (match) return match;
  // Keep the two shortcuts supported by the original v1 host.
  return actions.find(({ action }) => {
    const keybinding = legacyKeybinding(action);
    return matchesShortcut(event, keybinding);
  });
}

export function toPanelEntry(action: ActionItem, run: () => void): ActionPanelEntry {
  const keybinding = action.keybinding ?? legacyKeybinding(action);
  return {
    id: action.id,
    label: action.label,
    group: action.group ?? 0,
    shortcut: action.shortcut,
    keybinding,
    icon: action.icon ? resolveIconGlyph(action.icon) : ArrowUpRight,
    destructive: action.style === "destructive",
    run,
  };
}
