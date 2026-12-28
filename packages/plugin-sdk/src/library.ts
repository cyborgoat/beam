import type { ListFilter } from "./schema.js";

export function parseTags(value: string) {
  const seen = new Set<string>();
  return value.split(",").map(tag => tag.trim().replace(/^#+/, "").trim()).filter(tag => {
    const key = tag.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function libraryFilter(value: string, all: string, groups: string[]): ListFilter {
  const options = [
    { value: "all", label: all },
    { value: "pinned", label: "Pinned" },
    ...groups.map((name) => ({ value: "group:" + name, label: name })),
  ];
  const selected = options.find((option) => option.value === value) ?? options[0];
  return { id: "library", ...selected, searchable: true, groups: [{ options }] };
}

export function matchesQuery(query: string, ...fields: string[]) {
  const haystack = fields.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((term) => haystack.includes(term));
}
