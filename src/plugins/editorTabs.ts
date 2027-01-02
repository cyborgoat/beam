import type { TabMetadata, WorkspaceFolderChange } from "@beam/plugin-sdk";
import type { EditorTab, TransferPayload } from "./editorTransfer";
import type { PluginSession } from "./runtime";
import type { ActivePluginTarget } from "./usePluginSession";

// Host-only references never appear in the worker's open document IDs or snapshots.
export type ImageFile = { workspace: string; folder: string; name: string; source: string; removed?: boolean };

export function imageFile(workspace: string, folder: string, name: string): ImageFile {
  return { workspace, folder, name, source: encodeURIComponent(name) };
}

export function linkedImage(workspace: string, folder: string, source: string): ImageFile {
  const raw = source.split(/[?#]/)[0];
  let path: string;
  try { path = decodeURIComponent(raw).replaceAll("\\", "/"); }
  catch { return { workspace, folder, source, name: raw.split("/").pop() || source }; }
  const segments = path.split("/");
  const name = segments.pop()!;
  // Resolve relative links to the same tab as the sidebar. Leave absolute
  // and out-of-workspace links to the native Markdown resolver.
  const parts = folder ? folder.split(/[\\/]/) : [];
  if (!path.startsWith("/") && !path.includes(":")) {
    for (const segment of segments) {
      if (segment === "..") {
        if (!parts.pop()) return { workspace, folder, source, name };
      } else if (segment && segment !== ".") parts.push(segment);
    }
    return imageFile(workspace, parts.join(folder.includes("\\") ? "\\" : "/"), name);
  }
  return { workspace, folder, source, name };
}

export function sameImage(a: ImageFile | undefined, b: ImageFile) {
  return !!a && !a.removed && a.workspace === b.workspace && a.source === b.source &&
    a.folder.replaceAll("\\", "/") === b.folder.replaceAll("\\", "/");
}

export function remapImage(image: ImageFile, change: WorkspaceFolderChange): ImageFile {
  const from = change.from.replaceAll("\\", "/");
  const folder = image.folder.replaceAll("\\", "/");
  if (image.removed || image.workspace !== change.workspace ||
      (folder !== from && !folder.startsWith(from + "/"))) return image;
  if (change.to === null) return { ...image, removed: true };
  return { ...image, folder: change.to + image.folder.slice(from.length) };
}

export interface Page extends EditorTab {
  key: number;
  fallback: string;
  target: ActivePluginTarget;
  session?: PluginSession;
  preview?: boolean;
  meta?: TabMetadata;
  stopped?: boolean;
  pending?: { token: number; payload: TransferPayload };
}

export type DraftRow = {
  key: number;
  sectionId: string;
  parentId?: string;
  title: string;
  path: string;
  active: boolean;
};

// A draft belongs to a tab, even when two tabs propose the same destination.
// Leave the shared disk index and each worker's immutable tree alone.
export function sidebarDrafts(tabs: Page[], active: Page): DraftRow[] {
  const result: DraftRow[] = [];
  for (const page of tabs) {
    const draft = page.meta?.sidebarDraft;
    if (!draft || page.meta?.documentId || !page.meta?.workspace || page.meta.workspace !== active.meta?.workspace ||
        page.target.pluginId !== active.target.pluginId || page.revision !== active.revision) continue;
    const title = draft.filename || page.fallback + (draft.untitledSuffix ?? "");
    const path = [draft.folder.replaceAll("\\", "/"), title].filter(Boolean).join("/");
    result.push({ key: page.key, sectionId: draft.sectionId, parentId: draft.parentId, title, path, active: page === active });
  }
  return result;
}

// Only an unmodified preview can be replaced. Selecting an existing permanent
// tab also retires the previous preview without duplicating the destination.
export function selectEditorTab(tabs: Page[], next: Page): Page[] {
  const index = tabs.findIndex(tab => tab !== next && tab.preview && tab.meta && (tab.meta.documentId || tab.image) &&
    !tab.meta.dirty && !tab.stopped && !tab.pending);
  if (index < 0) return tabs.includes(next) ? tabs : [...tabs, next];
  if (tabs.includes(next)) return tabs.filter((_, i) => i !== index);
  return tabs.map((tab, i) => i === index ? next : tab);
}
