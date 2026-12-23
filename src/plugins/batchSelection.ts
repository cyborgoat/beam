import type { BatchAction, ListItem } from "@beam/plugin-sdk";
import type { ViewAction } from "./actions";

export type RowModifiers = { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean };
export type RowSelection = { anchor: string; ids: Set<string> };

export function selectRows(rows: ListItem[], current: string, previous: RowSelection | undefined,
  id: string, keys: RowModifiers): RowSelection {
  const anchor = previous?.anchor ?? current;
  if (keys.shiftKey) {
    const start = rows.findIndex(row => row.id === anchor);
    const end = rows.findIndex(row => row.id === id);
    const range = rows.slice(Math.min(start, end), Math.max(start, end) + 1);
    return { anchor, ids: new Set(range.map(row => row.id)) };
  }
  const ids = new Set(previous?.ids ?? [current]);
  if (ids.has(id) && ids.size > 1) ids.delete(id);
  else ids.add(id);
  return { anchor: ids.has(id) ? id : [...ids].at(-1)!, ids };
}

export function resolveBatchActions(actions: BatchAction[], rows: ListItem[], ids: Set<string>): ViewAction[] {
  const selected = rows.filter(row => ids.has(row.id));
  const shortcuts = new Set<string>();
  return actions.flatMap(action => {
    const targets = selected.filter(row => action.completed === undefined || !!row.completed === action.completed);
    if (!targets.length) return [];
    const format = (s: string) => s.replaceAll("{count}", String(targets.length));
    const c = action.confirmation;
    const keybinding = action.keybinding && !shortcuts.has(action.keybinding) ? action.keybinding : undefined;
    if (keybinding) shortcuts.add(keybinding);
    return [{
      action: { ...action, keybinding, label: format(action.label), confirmation: c && {
        title: format(c.title), description: format(c.description), confirmLabel: format(c.confirmLabel),
      } },
      itemIds: targets.map(row => row.id),
    }];
  });
}
