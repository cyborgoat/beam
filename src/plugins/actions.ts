import type { ActionItem, ListItem, PluginView } from "@beam/plugin-sdk";
import { ArrowUpRight } from "lucide-react";
import type { ActionPanelEntry } from "../ActionPanel";
import { resolveIconGlyph } from "../PluginIcon";
import { formatShortcutParts, mac, matchesShortcut } from "../preferences-client";

export interface ViewAction {
  action: ActionItem;
  itemId?: string;
}

export const formSubmitBinding = "mod+Enter";

function platformBinding(keybinding: string): string {
  return keybinding.split("+").map((part) =>
    part === "mod" ? (mac ? "super" : "control") : part,
  ).join("+");
}

export function isActionBinding(event: Parameters<typeof matchesShortcut>[0], binding: string) {
  return matchesShortcut(event, platformBinding(binding));
}

function legacyKeybinding(action: ActionItem): string | undefined {
  if (action.keybinding) return undefined;
  if (action.shortcut?.includes("N") || action.id.endsWith(".new")) return "mod+KeyN";
  if (action.shortcut?.includes("E") || action.id.endsWith(".edit")) return "mod+KeyE";
  return undefined;
}

export function actionKeys(action: ActionItem): string[] | undefined {
  return action.keybinding ? formatShortcutParts(platformBinding(action.keybinding)) : action.shortcut;
}

export function resolveActions(view: PluginView, item?: ListItem): ViewAction[] {
  const row = view.kind === "list" ? item : undefined;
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
    return { action: { ...submit, id: view.submitActionId, label: view.submitLabel, keybinding: view.editor ? "mod+KeyS" : formSubmitBinding } };
  }
  const row = view.kind === "list" ? item : undefined;
  const action = row?.primaryAction ?? row?.actions?.[0] ?? view.primaryAction ??
    (view.kind === "detail" ? view.actions?.[0] : undefined);
  if (action) return { action, itemId: row?.id };
  return undefined;
}

export function boundAction(event: Parameters<typeof matchesShortcut>[0], actions: ViewAction[]) {
  const match = actions.find(({ action }) => action.keybinding && isActionBinding(event, action.keybinding));
  if (match) return match;
  // Keep the two shortcuts supported by the original v1 host.
  return actions.find(({ action }) => {
    const keybinding = legacyKeybinding(action);
    return keybinding && isActionBinding(event, keybinding);
  });
}

export function toPanelEntry(action: ActionItem, run: () => void): ActionPanelEntry {
  const keybinding = action.keybinding ?? legacyKeybinding(action);
  return {
    id: action.id,
    label: action.label,
    group: action.group ?? 0,
    shortcut: action.shortcut,
    keybinding: keybinding ? platformBinding(keybinding) : undefined,
    icon: action.icon ? resolveIconGlyph(action.icon) : ArrowUpRight,
    destructive: action.style === "destructive",
    run,
  };
}
