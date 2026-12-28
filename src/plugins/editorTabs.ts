import type { TabMetadata } from "@beam/plugin-sdk";

type Tab = { preview?: boolean; meta?: TabMetadata; stopped?: boolean; pending?: number };

export type DraftRow = {
  key: number;
  sectionId: string;
  parentId?: string;
  title: string;
  path: string;
  active: boolean;
};

type Page = Tab & { key: number; fallback: string; target: { pluginId: string }; mount: { revision: number } };

// A draft belongs to a tab, even when two tabs propose the same destination.
// Leave the shared disk index and each worker's immutable tree alone.
export function sidebarDrafts(tabs: Page[], active: Page): DraftRow[] {
  const result: DraftRow[] = [];
  for (const page of tabs) {
    const draft = page.meta?.sidebarDraft;
    if (!draft || page.meta?.documentId || !page.meta?.workspace || page.meta.workspace !== active.meta?.workspace ||
        page.target.pluginId !== active.target.pluginId || page.mount.revision !== active.mount.revision) continue;
    const title = draft.filename || page.fallback + (draft.untitledSuffix ?? "");
    const path = [draft.folder.replaceAll("\\", "/"), title].filter(Boolean).join("/");
    result.push({ key: page.key, sectionId: draft.sectionId, parentId: draft.parentId, title, path, active: page === active });
  }
  return result;
}

// Only an unmodified preview can be replaced. Selecting an existing permanent
// tab also retires the previous preview without duplicating the destination.
export function selectEditorTab<T extends Tab>(tabs: T[], next: T): T[] {
  const index = tabs.findIndex(tab => tab !== next && tab.preview && tab.meta?.documentId &&
    !tab.meta.dirty && !tab.stopped && tab.pending === undefined);
  if (index < 0) return tabs.includes(next) ? tabs : [...tabs, next];
  if (tabs.includes(next)) return tabs.filter((_, i) => i !== index);
  return tabs.map((tab, i) => i === index ? next : tab);
}
