import type { CommandRow, SearchItem } from "./bindings";

export type Row = SearchItem | CommandRow;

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
  return "path" in row && row.category !== "app";
}

function groupId(row: Row) {
  if ("kind" in row) return row.exact || row.alias_hint || row.kind === "instant" ? "priority" : "commands";
  if (row.category === "app") return "applications";
  return row.category === "folder" ? "folders" : "files";
}

// Rust classifies and orders candidates, including learning and path proximity.
// Keep that order within each group. A loose hit never displaces a clear one.
function strong(row: Row) {
  return row.match_tier !== "path" && row.match_tier !== "fuzzy" && row.match_tier !== "substring";
}

export function orderResults(items: Row[]) {
  const groups: Record<ReturnType<typeof groupId>, Row[]> = {
    priority: [], applications: [], commands: [], folders: [], files: [],
  };
  let webItem: CommandRow | undefined;
  for (const item of items) {
    if ("kind" in item && item.kind === "web") {
      webItem = item;
      continue;
    }
    groups[groupId(item)].push(item);
  }

  const localItems = groups.priority;
  const weak: Row[] = [];
  let bestMatch: Row | undefined;
  for (const group of [groups.applications, groups.commands, groups.folders, groups.files]) {
    for (const row of group) {
      if (strong(row)) {
        bestMatch ??= row;
        localItems.push(row);
      } else {
        weak.push(row);
      }
    }
  }
  localItems.push(...weak);
  const displayGroup = (row: Row) => row === bestMatch ? "best" : groupId(row);
  return { localItems, bestMatch, displayGroup, webItem };
}
