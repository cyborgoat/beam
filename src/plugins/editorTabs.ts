import type { TabMetadata } from "@beam/plugin-sdk";

type Tab = { preview?: boolean; meta?: TabMetadata; stopped?: boolean; pending?: number };

// Only an unmodified preview can be replaced. Selecting an existing permanent
// tab also retires the previous preview without duplicating the destination.
export function selectEditorTab<T extends Tab>(tabs: T[], next: T): T[] {
  const index = tabs.findIndex(tab => tab !== next && tab.preview && tab.meta?.documentId &&
    !tab.meta.dirty && !tab.stopped && tab.pending === undefined);
  if (index < 0) return tabs.includes(next) ? tabs : [...tabs, next];
  if (tabs.includes(next)) return tabs.filter((_, i) => i !== index);
  return tabs.map((tab, i) => i === index ? next : tab);
}
