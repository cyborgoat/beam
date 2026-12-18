import assert from "node:assert/strict";
import test from "node:test";
import { aliasIssue, localCommands, localExample, parseSubcommands } from "../src/plugins/aliases.ts";
import { orderResults } from "../src/searchGroups.ts";

const commands = [
  { id: "beam.fixture/add", name: "Add", options: { alias: "" } },
  { id: "beam.fixture/find", name: "Find", options: { alias: "" } },
];
const group = { alias: "rec", subcommands: { add: ["new"], find: ["all", "list"] } };
const plugin = { id: "fixture", commands, alias_group: group };
const settings = { modules: [plugin, { id: "plain", commands: [{ id: "beam.plain/open", options: { alias: "browse" } }] }], links: [{ id: 12, options: { alias: "docs" } }] };

test("alias editing checks format and global collisions, excluding the current shortcut", () => {
  for (const value of ["", "a".repeat(32), "q_1-A", "new", "REC"]) {
    assert.equal(aliasIssue(settings, value, plugin.id), "");
  }
  for (const value of ["a".repeat(33), "1bad", "rec all", "?", "a!", "中文", "Key"]) {
    assert.match(aliasIssue(settings, value), /Start with/);
  }
  assert.match(aliasIssue(settings, "DOCS"), /assigned/);
  assert.match(aliasIssue(settings, "browse", plugin.id), /assigned/);
  assert.match(aliasIssue(settings, "rec", 12), /assigned/);
  assert.equal(aliasIssue(settings, "docs", 12), "");
});

test("synonyms are single tokens scoped to the group and can be cleared", () => {
  assert.deepEqual(parseSubcommands("all, docs", group, "find"), { aliases: ["all", "docs"], issue: "" });
  assert.deepEqual(parseSubcommands("", group, "find").aliases, []);
  for (const value of ["all,", "one two", "all,ALL", "NEW", "!"]) {
    assert.ok(parseSubcommands(value, group, "find").issue);
  }
});

test("overview examples use the longest alias and preserve arguments after edits", () => {
  const original = localCommands(plugin);
  assert.ok(original.every(command => !command.alias));
  const renamed = localCommands({ ...plugin,
    alias_group: { alias: "log", subcommands: { add: ["add"], find: ["show"] } } });
  const example = { input: "REC LIST My  Records", description: "Find" };
  assert.equal(localExample(example, original, renamed).input, "log show My  Records");
  assert.equal(localExample({ ...example, input: "rec listless" }, original, renamed).input, "rec listless");
  const long = { ...example, input: "rec all " + "x".repeat(248) };
  assert.equal(localExample(long, original, renamed).input, "Find");
  const cleared = localCommands({ ...plugin, alias_group: { ...group, alias: "" } });
  assert.deepEqual(cleared[1].shortcuts, []);
  assert.equal(localExample(example, original, cleared).input, "Find");
});

test("subcommand suggestions precede unrelated matches without a default action", () => {
  const suggestion = { kind: "command", exact: false, alias_hint: "rec all · rec list" };
  const app = { category: "app", path: "/app", match_tier: "exact" };
  assert.deepEqual(orderResults([app, suggestion], []).localItems, [suggestion, app]);
});
