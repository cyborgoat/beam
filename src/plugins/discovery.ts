import type { CatalogPlugin_Serialize as Entry, ModuleInfo } from "../bindings";

export function matchesPlugin(item: Entry | ModuleInfo, local: ModuleInfo | undefined, query: string) {
  if (!query.trim()) return true;

  const terms = [item.name, item.description, item.id, ...item.permissions];
  if (item.tools) terms.push("Beam AI");
  if ("downloadUrl" in item) {
    for (const command of item.commands)
      terms.push(command.name, command.alias, command.subtitle, ...command.shortcuts, ...command.keywords);
  }
  if (local) {
    terms.push(...local.keywords);
    for (const command of local.commands) terms.push(command.name, command.options.alias);
    const group = local.alias_group;
    if (group) terms.push(group.alias, ...Object.values(group.subcommands).flat());
  }
  const index = terms.join(" ").toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(term => index.includes(term));
}
