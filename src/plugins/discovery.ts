import type { CatalogPlugin_Serialize as Entry, ModuleInfo } from "../bindings";

export const unfiltered = { query: "", status: "All statuses", permission: "All permissions" };
export type Filters = typeof unfiltered;

export function matchesPlugin(item: Entry | ModuleInfo, local: ModuleInfo | undefined, update: boolean, filters: Filters) {
  switch (filters.status) {
    case "Updates": if (!update) return false; break;
    case "Installed": if (!local) return false; break;
    case "Not installed": if (local) return false; break;
    case "Enabled": if (!local?.enabled) return false; break;
    case "Disabled": if (local?.enabled !== false) return false; break;
    case "Live access": if (!local?.live_access) return false; break;
  }
  if (filters.permission !== unfiltered.permission && !item.permissions.includes(filters.permission)) return false;
  if (!filters.query.trim()) return true;

  const terms = [item.name, item.description, item.id, ...item.permissions];
  if ("downloadUrl" in item) {
    for (const command of item.commands)
      terms.push(command.name, command.alias, command.subtitle, ...command.shortcuts, ...command.keywords);
  }
  if (local) {
    terms.push(...local.keywords);
    for (const command of [...local.commands, ...local.dynamic_commands]) terms.push(command.name, command.options.alias);
    const group = local.alias_group;
    if (group) terms.push(group.alias, ...Object.values(group.subcommands).flat());
  }
  const index = terms.join(" ").toLowerCase();
  return filters.query.toLowerCase().trim().split(/\s+/).every(term => index.includes(term));
}
