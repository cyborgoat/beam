import { shortcuts, type ActionItem, type ListItem, type PluginView } from "@beam/plugin-sdk";
import { ArrowUpRight } from "lucide-react";
import type { ActionPanelEntry } from "../ActionPanel";
import { resolveIconGlyph } from "../pluginGlyphs";
import type { LauncherKey } from "../useLauncherFocus";
import { matchesShortcut, shortcutId } from "../shortcuts";

export interface ViewAction {
  action: ActionItem;
  itemId?: string;
  itemIds?: string[];
}

export function hasSelectableRows(view: PluginView) {
  return view.kind === "list" || view.kind === "grid" || view.kind === "table" || view.kind === "calendar";
}

// Preserve menu access to colliding actions, but show and dispatch a shortcut only once.
function uniqueActions(actions: (ActionItem | undefined)[], reserved: readonly string[]) {
  const ids = new Set<string>();
  const keys = new Set(reserved.map(shortcutId));
  const result: ActionItem[] = [];
  for (const action of actions) {
    if (!action || ids.has(action.id)) continue;
    ids.add(action.id);
    const key = action.keybinding && shortcutId(action.keybinding);
    result.push(key && keys.has(key) ? { ...action, keybinding: undefined, shortcut: undefined } : action);
    if (key) keys.add(key);
  }
  return result;
}

function rowCandidates(item: ListItem) {
  return [item.primaryAction, ...(item.actions ?? []), item.openAction, item.trailingAction];
}

export function rowActions(item: ListItem, reserved: readonly string[] = []) {
  return uniqueActions(rowCandidates(item), reserved);
}

export function resolveActions(view: PluginView | null, item?: ListItem, batch?: ViewAction[], reserved: readonly string[] = []): {
  activePrimaryAction?: ViewAction;
  availableActions: ViewAction[];
  footerAction?: ActionItem;
  iconAction?: ActionItem;
} {
  if (batch) return { availableActions: batch, activePrimaryAction: batch.find(entry => entry.action.style !== "destructive") };
  if (!view) return { availableActions: [] };
  const row = hasSelectableRows(view) ? item : undefined;
  const activePrimaryAction = primaryAction(view, row);
  // Row actions win over view actions. The resolved form submit owns its label and binding.
  const candidates = [...(row ? rowCandidates(row) : []), ...(view.actions ?? [])];
  if (activePrimaryAction && (view.kind === "form" || !candidates.some(a => a?.id === activePrimaryAction.action.id))) {
    candidates.unshift(activePrimaryAction.action);
  }
  const availableActions = uniqueActions(candidates, reserved).map(action => ({ action, itemId: row?.id }));
  availableActions.sort((left, right) => (left.action.group ?? 0) - (right.action.group ?? 0));
  const [footerAction, iconAction] = view.kind === "form"
    ? view.footerActionIds?.map(id => availableActions.find(entry => entry.action.id === id)?.action) ?? [] : [];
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

export function formShortcut(event: LauncherKey, primary?: ActionItem, footer?: ActionItem) {
  if (matchesShortcut(event, shortcuts.submit)) return footer?.keybinding === shortcuts.submit ? footer : primary;
  if (primary?.keybinding === "Enter") {
    if (matchesShortcut(event, shortcuts.save)) return primary;
    // Pickers, tags, checklist rows and focused buttons own Enter.
    if (!(event.target instanceof Element && event.target.matches(
      ".ext-view, .ext-form, .ext-form [data-title] input, .ext-form [data-body] textarea",
    ))) return;
  }
  if (matchesShortcut(event, primary?.keybinding)) return primary;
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
