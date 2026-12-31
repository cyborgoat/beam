import type { AiItem } from "@beam/plugin-sdk";
import { t } from "../i18n.ts";
import type { PluginSession } from "../plugins/runtime";
import type { MentionOption } from "./broker";
import { searchOptions } from "./chatDraft.ts";

export type Level = { source?: string; section?: "items" | "folders" | "actions"; folder?: AiItem };
export type Position = { cursor?: string; offset?: number };
export type Entry = {
  label: string; detail?: string; icon: "folder" | "item" | "source" | "action";
  option?: MentionOption; open?: Level;
};
export type PickerPage = { title: string; entries: Entry[]; next?: Position; source?: string; home?: boolean };
const size = 7;

function sourceEntry(source: MentionOption): Entry {
  return { label: source.title, icon: "source", open: { source: source.pluginId } };
}

function reference(option: MentionOption): Entry {
  const folder = option.item?.kind === "folder";
  return {
    label: option.title, detail: option.item ? option.description : option.plugin,
    icon: folder ? "folder" : option.item ? "item" : "action", option,
    open: folder ? { source: option.pluginId, folder: option.item } : undefined,
  };
}

// Resolve the longest complete name only. A partial source name never opens private records.
export function mentionSource(sources: MentionOption[], input: string) {
  const lower = input.toLowerCase();
  const matches = sources.flatMap(({ pluginId, title }) => [...new Set([title, pluginId])]
    .filter(name => lower.startsWith(name.toLowerCase() + " "))
    .map(name => ({ source: pluginId, length: name.length }))).sort((a,b) => b.length - a.length);
  const first = matches[0];
  if (!first || matches.some(m => m.length === first.length && m.source !== first.source)) return;
  return { source: first.source, query: input.slice(first.length).trim() };
}

export async function pickerPage(session: Pick<PluginSession, "mentionCatalog" | "mentionPage">, id: string,
  signal: AbortSignal, sources: MentionOption[], level: Level, input: string, position: Position): Promise<PickerPage> {
  const direct = !level.section && !level.folder && mentionSource(sources, input);
  if (direct) level = { source: direct.source };
  let query = direct ? direct.query : input.trim();
  const provider = sources.find(p => p.pluginId === level.source);
  const { cursor, offset = 0 } = position;
  const page = (title: string, rows: Entry[], nextCursor?: string): PickerPage => ({
    title, source: provider?.pluginId, entries: rows.slice(offset, offset + size),
    next: offset + size < rows.length ? { cursor, offset: offset + size } : nextCursor ? { cursor: nextCursor } : undefined,
  });
  if (!provider) {
    const matched = searchOptions(sources, query);
    const actions = query && !matched.length
      ? await session.mentionCatalog(id, signal, sources.map(p => p.pluginId)) : [];
    return page(t("All plugins"), [...matched.map(sourceEntry), ...searchOptions(actions, query).map(reference)]);
  }

  const source = provider.pluginId;
  const { section } = level;
  let folder = level.folder;
  if (section === "actions") {
    const actions = await session.mentionCatalog(id, signal, [source]);
    return page(provider.title + " › " + t("Actions"), searchOptions(actions, query).map(reference));
  }
  if (!folder && !section && query.includes("/")) {
    const path = query.slice(0, query.lastIndexOf("/"));
    const result = await session.mentionPage(id, signal, source, { view: "folders", query: path, limit: size });
    const matches = result.rows.filter(r => r.item?.kind === "folder" && r.title.toLowerCase() === path.toLowerCase());
    if (matches.length === 1) {
      folder = matches[0].item;
      query = query.slice(path.length + 1).trim();
    }
  }

  const home = !section && !folder && !query;
  const data = await session.mentionPage(id, signal, source, {
    view: section ?? (folder ? "children" : home ? "recent" : "search"), query,
    limit: home ? 3 : size, cursor, parentId: folder?.id,
  });
  const items = data.rows.map(reference);
  if (folder || section) {
    const label = folder?.title ?? (section === "folders" ? t("Folders") : t("All items"));
    return page(provider.title + " › " + label, items, data.nextCursor);
  }
  if (!home) {
    const plugins = !direct && !cursor ? searchOptions(sources, query).map(sourceEntry) : [];
    let actions = !cursor ? searchOptions(data.actions, query) : [];
    if (!direct && !cursor && !plugins.length && !actions.length && !items.length) {
      const otherSources = sources.filter(p => p.pluginId !== source).map(p => p.pluginId);
      if (otherSources.length) actions = searchOptions(await session.mentionCatalog(id, signal, otherSources), query);
    }
    const rows = [...items, ...actions.map(reference)];
    if (actions.length) rows.sort((a,b) => Number(b.label.toLowerCase() === query.toLowerCase()) -
      Number(a.label.toLowerCase() === query.toLowerCase()));
    return page(provider.title, [...plugins, ...rows], data.nextCursor);
  }
  if (data.folders) items.push({ label: t("Folders"), icon: "folder", open: { source, section: "folders" } });
  if (data.hasItems) items.push({ label: t("All items"), icon: "item", open: { source, section: "items" } });
  if (data.actions.length) {
    items.push({ label: t("Actions"), icon: "action", open: { source, section: "actions" } });
    items.push({ label: t("Mention {0}", provider.title), icon: "source", option: provider });
  }
  return { ...page(provider.title, items), home: true };
}
