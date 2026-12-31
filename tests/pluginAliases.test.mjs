import assert from "node:assert/strict";
import test from "node:test";
import { activationConflict, aliasIssue, localCommands, localExample, parseSubcommands } from "../src/plugins/aliases.ts";
import fixtures from "./fixtures/plugin-manifests.json" with { type: "json" };

test("alias tokens match the SDK and host manifest fixtures", () => {
  for (const { valid, patch } of fixtures.cases) {
    if (Object.keys(patch).length !== 1 || patch.commands?.length !== 1) continue;
    const alias = patch.commands[0].alias;
    if (typeof alias === "string") assert.equal(!aliasIssue(undefined, alias), valid, alias);
  }
});

const commands = [
  { id: "beam.fixture/add", name: "Add", options: { alias: "" } },
  { id: "beam.fixture/find", name: "Find", options: { alias: "" } },
];
const group = { alias: "rec", subcommands: { add: ["new"], find: ["all", "list"] } };
const plugin = { id: "fixture", name: "Records", enabled: true, commands, alias_group: group };
const plain = { id: "plain", name: "Library", enabled: true,
  commands: [{ id: "beam.plain/open", name: "Open", options: { enabled: true, alias: "browse" } }] };
const docs = { id: "beam.saved/12", name: "Docs", options: { enabled: true, alias: "docs" } };
const saved = { id: "saved", name: "Saved", enabled: true, commands: [docs] };
const settings = { modules: [plugin, plain, saved] };

test("only active owners reserve aliases", () => {
  const disabled = settings.modules.map(module => ({ ...module, enabled: false }));
  for (const alias of ["rec", "browse", "docs"]) {
    assert.equal(aliasIssue({ ...settings, modules: disabled }, alias), "");
  }
  const links = [{ ...docs, options: { ...docs.options, enabled: false } }];
  assert.equal(aliasIssue({ modules: [plugin, plain, { ...saved, commands: links }] }, "docs"), "");
  assert.match(aliasIssue(settings, "docs"), /Saved \/ Docs/);
  assert.match(aliasIssue(settings, "BROWSE"), /Library \/ Open/);
  assert.match(aliasIssue(settings, "rec"), /Records/);
});

test("activation points to the conflicting command, prefix or link", () => {
  assert.equal(activationConflict(settings, plugin), undefined);
  const disabled = { ...plugin, enabled: false, alias_group: { ...group, alias: "docs" } };
  assert.match(activationConflict(settings, disabled).issue, /Saved .*Docs/);
  const link = { ...docs, options: { enabled: true, alias: "BROWSE" } };
  const off = { ...saved, enabled: false, commands: [link] };
  const result = activationConflict({ modules: [plain, off] }, off);
  assert.equal(result.item, link);
  assert.match(result.issue, /Library .*Open/);
  link.options.enabled = false;
  assert.equal(activationConflict({ modules: [plain, off] }, off), undefined);
});

test("alias editing checks format and global collisions, excluding the current shortcut", () => {
  assert.equal(aliasIssue(settings, "new"), "");
  assert.equal(aliasIssue(settings, " REC ", plugin.id), "");
  assert.match(aliasIssue(settings, "DOCS"), /assigned/);
  assert.match(aliasIssue(settings, "browse", plugin.id), /assigned/);
  assert.match(aliasIssue(settings, "rec", docs.id), /assigned/);
  assert.equal(aliasIssue(settings, "docs", docs.id), "");
});

test("subcommand paths are scoped to the group and can be cleared", () => {
  assert.deepEqual(parseSubcommands("all, docs", group, "find"), { aliases: ["all", "docs"], issue: "" });
  assert.deepEqual(parseSubcommands("", group, "find").aliases, []);
  assert.deepEqual(parseSubcommands("one  two, one three", group, "find"), { aliases: ["one two", "one three"], issue: "" });
  for (const value of ["all,", "one, one two", "one two, ONE TWO", "new entry", "all,ALL", "NEW", "!"]) {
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
