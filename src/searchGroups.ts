import type { CommandRow, PluginSearchResult, SearchItem } from "./bindings";

export type Row = SearchItem | CommandRow | PluginSearchResult;

export const groupNames: Record<string, string> = {
  commands: "Beam Commands",
  applications: "Applications",
  folders: "Folders",
  files: "Files",
  priority: "Beam Commands",
};

export function groupId(row: Row) {
  if ("item_label" in row) return "plugin:" + row.plugin;
  if ("kind" in row) return row.exact || row.kind === "instant" ? "priority" : "commands";
  if (row.category === "app") return "applications";
  return row.category === "folder" ? "folders" : "files";
}

// Keep absent plugins in the stored sequence so reinstalling restores their position.
export function orderedGroups(saved: string[], plugins: string[]) {
  const builtins = ["commands", "applications", "folders", "files"];
  const order = [...new Set(saved.filter(id => builtins.includes(id) || id.startsWith("plugin:")).concat(builtins))];
  const added = [...new Set(plugins.map(id => "plugin:" + id))].filter(id => !order.includes(id)).sort();
  const last = order.reduce((index, id, i) => id.startsWith("plugin:") ? i : index, order.indexOf("commands"));
  order.splice(last + 1, 0, ...added);
  return order;
}

export function orderResults(items: Row[], saved: string[]) {
  const groups = new Map<string, Row[]>();
  const plugins = new Set<string>();
  for (const item of items) {
    if ("item_label" in item) plugins.add(item.plugin);
    const id = groupId(item);
    const bucket = groups.get(id);
    if (bucket) bucket.push(item);
    else groups.set(id, [item]);
  }
  const order = orderedGroups(saved, [...plugins]);
  return ["priority", ...order].flatMap(id => groups.get(id) ?? []);
}
