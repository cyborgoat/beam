import type { CommandRow, MatchTier, PluginSearchResult, SearchItem } from "./bindings";

export type Row = SearchItem | CommandRow | PluginSearchResult;

export const groupNames: Record<string, string> = {
  favorites: "Favorites",
  commands: "Beam Commands",
  applications: "Applications",
  folders: "Folders",
  files: "Files",
  priority: "Beam Commands",
  best: "Best Match",
  names: "Name Matches",
};

export function opensOnClick(row: Row) {
  return "item_label" in row || ("path" in row && row.category !== "app");
}

export function groupId(row: Row, bestMatch?: Row) {
  if (row === bestMatch) return "best";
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

const matchRank: Record<MatchTier, number> = {
  path: 0, fuzzy: 0, typo: 1, substring: 2, prefix: 3, qualified_exact: 4, exact: 5,
};

function rank(row: Row, term: string) {
  if (!term) return 0;
  if ("match_tier" in row) return matchRank[row.match_tier];
  // Commands can match a description or keyword instead of the title.
  const name = row.name.toLowerCase();
  if (name === term) return matchRank.exact;
  if (name.startsWith(term)) return matchRank.prefix;
  return name.includes(term) ? matchRank.substring : 0;
}

export function orderResults(items: Row[], saved: string[], query: string) {
  const term = query.trim().toLowerCase();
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
  groups.get("commands")?.sort((a, b) => rank(b, term) - rank(a, term));
  const order = orderedGroups(saved, [...plugins]);
  const regular = order.flatMap(id => groups.get(id) ?? []);

  // The index already orders apps by full name, then prefix and learned preference.
  // Only the winner gets this preference. Other rows keep their normal match tiers.
  let bestMatch = term
    ? groups.get("applications")?.find(item => item.name.toLowerCase().startsWith(term))
    : undefined;
  let bestRank = bestMatch ? matchRank.exact : 0;
  const nameMatches = new Set<Row>();
  for (const item of regular) {
    const score = rank(item, term);
    if (score >= matchRank.prefix) nameMatches.add(item);
    if (!score || score < bestRank) continue;
    if (score > bestRank ||
        (bestMatch && groupId(item) === "applications" && groupId(bestMatch) !== "applications")) {
      bestMatch = item;
      bestRank = score;
    }
  }
  const localItems = groups.get("priority") ?? [];
  if (bestMatch) {
    localItems.push(bestMatch);
    nameMatches.delete(bestMatch);
  }
  // Stable sorting preserves the saved groups and learned ordering within each tier.
  const promoted = [...nameMatches].sort((a, b) => rank(b, term) - rank(a, term));
  localItems.push(...promoted, ...regular.filter(item => item !== bestMatch && !nameMatches.has(item)));
  const displayGroup = (row: Row) => nameMatches.has(row) ? "names" : groupId(row, bestMatch);
  return { localItems, bestMatch, displayGroup, webItem };
}
