import type { CommandRow, PluginSearchResult, SearchItem } from "./bindings";

export type Row = SearchItem | CommandRow | PluginSearchResult;

export const groupNames: Record<string, string> = {
  favorites: "Favorites",
  commands: "Commands",
  applications: "Applications",
  folders: "Folders",
  files: "Files",
  priority: "Commands",
  best: "Best Match",
};

export function opensOnClick(row: Row) {
  return "item_label" in row || ("path" in row && row.category !== "app");
}

export function groupId(row: Row, bestMatch?: Row) {
  if (row === bestMatch) return "best";
  if ("item_label" in row) return "plugin:" + row.plugin;
  if ("kind" in row) return row.exact || row.alias_hint || row.kind === "instant" ? "priority" : "commands";
  if (row.category === "app") return "applications";
  return row.category === "folder" ? "folders" : "files";
}

// Keep absent plugins in the stored sequence so reinstalling restores their position.
export function orderedGroups(saved: string[], plugins: string[]) {
  const builtins = ["applications", "commands", "folders", "files"];
  const order = [...new Set(saved.filter(id => builtins.includes(id) || id.startsWith("plugin:")).concat(builtins))];
  const added = [...new Set(plugins.map(id => "plugin:" + id))].filter(id => !order.includes(id)).sort();
  const last = order.reduce((index, id, i) => id.startsWith("plugin:") ? i : index, order.indexOf("commands"));
  order.splice(last + 1, 0, ...added);
  return order;
}

// Rust classifies and orders candidates, including learning and path proximity.
// Keep that order within each group. A loose hit never displaces a clear one.
function strong(row: Row) {
  return row.match_tier !== "path" && row.match_tier !== "fuzzy" && row.match_tier !== "substring";
}

export function orderResults(items: Row[], saved: string[]) {
  const groups = new Map<string, Row[]>();
  const plugins = new Set<string>();
  let webItem: CommandRow | undefined;
  for (const item of items) {
    if ("kind" in item && item.kind === "web") {
      webItem = item;
      continue;
    }
    if ("item_label" in item) plugins.add(item.plugin);
    const id = groupId(item);
    const bucket = groups.get(id);
    if (bucket) bucket.push(item);
    else groups.set(id, [item]);
  }

  const localItems = groups.get("priority") ?? [];
  const weak: Row[] = [];
  let bestMatch: Row | undefined;
  for (const id of orderedGroups(saved, [...plugins])) {
    for (const row of groups.get(id) ?? []) {
      if (strong(row)) {
        bestMatch ??= row;
        localItems.push(row);
      } else {
        weak.push(row);
      }
    }
  }
  localItems.push(...weak);
  const displayGroup = (row: Row) => groupId(row, bestMatch);
  return { localItems, bestMatch, displayGroup, webItem };
}
