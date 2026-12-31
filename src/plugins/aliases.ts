import { t } from "../i18n.ts";
import { aliasToken, hasParentCommand, subcommandPath } from "../../scripts/alias-token.mjs";
import type { AliasGroup, CatalogCommand_Serialize, ModuleInfo, PluginSettings, UsageExample_Serialize } from "../bindings";

const formatIssue = () => t("Start with a letter. Use up to 32 letters (A–Z), digits, _ or -.");

export function aliasIssue(settings: PluginSettings | undefined, value: string, current?: string) {
  const token = value.trim();
  if (!token) return "";
  if (!aliasToken(token)) return formatIssue();
  const key = token.toLowerCase();
  const conflict = (name: string) => t("“{0}” is already assigned to {1}. Choose another alias or leave it blank.", token, name);
  for (const module of settings?.modules ?? []) {
    if (!module.enabled) continue;
    if (module.id !== current && module.alias_group?.alias.toLowerCase() === key) return conflict(module.name);
    const command = module.commands.find(cmd => cmd.options.enabled && cmd.id !== current && cmd.options.alias.toLowerCase() === key);
    if (command) return conflict(`${module.name} / ${command.name}`);
  }
  return "";
}

// Use the editor's rules to take a blocked switch directly to the saved shortcut.
export function activationConflict(settings: PluginSettings | undefined, module: ModuleInfo) {
  if (!settings || module.enabled) return;
  if (module.alias_group) {
    const issue = aliasIssue(settings, module.alias_group.alias, module.id);
    if (issue) return { issue };
  }
  for (const cmd of module.commands) {
    if (!cmd.options.enabled) continue;
    const issue = aliasIssue(settings, cmd.options.alias, cmd.id);
    if (issue) return { issue, item: cmd };
  }
}

export function parseSubcommands(value: string, group: AliasGroup, id: string) {
  const aliases = value.trim() ? value.split(",").map(part => part.trim().replace(/\s+/g, " ")) : [];
  const used = new Set(Object.entries(group.subcommands)
    .flatMap(([key, tokens]) => key === id ? [] : tokens.map(token => token.toLowerCase())));
  for (const token of aliases) {
    if (!token) return { aliases, issue: t("Enter a subcommand after each comma.") };
    if (!subcommandPath(token)) return { aliases, issue: t("Use up to 223 characters. Each word must start with a letter and follow the alias rules.") };
    const key = token.toLowerCase();
    if (used.has(key)) return { aliases, issue: t("“{0}” is already used in this group.", token) };
    used.add(key);
  }
  if (hasParentCommand(used)) return { aliases, issue: t("A command cannot also be a group. Choose a different subcommand.") };
  return { aliases, issue: "" };
}

export function localCommands(module: ModuleInfo) {
  const group = module.alias_group;
  return module.commands.map(command => {
    const id = command.id.split("/")[1];
    const tokens = group && Object.hasOwn(group.subcommands, id) ? group.subcommands[id] : [];
    return { id, name: command.name, alias: command.options.alias,
      shortcuts: group?.alias ? tokens.map(token => group.alias + " " + token) : [] };
  });
}

// Match the longest original shortcut before replacing it with the user's current one.
export function localExample(example: UsageExample_Serialize, original: CatalogCommand_Serialize[], current: ReturnType<typeof localCommands>) {
  const match = original.flatMap(command => [command.alias, ...command.shortcuts]
    .filter(Boolean).map(shortcut => ({ command, shortcut })))
    .sort((a, b) => b.shortcut.length - a.shortcut.length)
    .find(({ shortcut }) => example.input.slice(0, shortcut.length).toLowerCase() === shortcut.toLowerCase()
      && /^($|\s)/.test(example.input.slice(shortcut.length)));
  if (!match) return example;
  const { command, shortcut } = match;
  const item = current.find(cmd => command.id ? cmd.id === command.id : cmd.name === command.name);
  if (!item) return example;
  const synonym = command.shortcuts.indexOf(shortcut);
  const replacement = synonym < 0 ? item.alias || item.shortcuts[0]
    : item.shortcuts[synonym] || item.shortcuts[0] || item.alias;
  const suffix = example.input.slice(shortcut.length);
  if (!replacement || replacement.length + suffix.length > 256) {
    return { input: item.name, description: t("Press Enter to open ") + item.name + "." };
  }
  return { ...example, input: replacement + suffix };
}
