import assert from "node:assert/strict";
import test from "node:test";
import { groupId, opensOnClick, orderResults } from "../src/searchGroups.ts";

const command = name => ({ kind: "command", name, exact: false });
const app = { name: "ChatGPT", path: "/Applications/ChatGPT.app", category: "app", match_tier: "prefix" };
const file = { name: "chat.md", path: "/chat.md", category: "text", match_tier: "prefix" };
const weak = command("New Entry");
const content = { name: "Meeting", plugin: "fixture", item_label: "Entry", match_tier: "path" };

test("a strong app match appears once above weak command and content matches", () => {
  for (const [term, match_tier] of [
    ["chat", "prefix"], ["CHATGPT", "exact"], ["gpt", "substring"], ["chagGPT", "typo"],
  ]) {
    const item = { ...app, match_tier };
    const { localItems, bestMatch } = orderResults([weak, content, item], [], term);
    assert.deepEqual(localItems, [item, weak, content]);
    assert.equal(groupId(localItems[0], bestMatch), "best");
  }
});

test("app name prefixes win Best Match over whole folder names, regardless of group order", () => {
  for (const [query, name] of [["chat", "ChatGPT"], ["CAL", "Calendar"]]) {
    const application = { ...app, name, path: "/Applications/" + name + ".app" };
    const folders = [1, 2, 3].map(i => ({
      name: query.toLowerCase(), path: "/projects/" + i + "/" + query,
      category: "folder", match_tier: "exact",
    }));
    const result = orderResults([...folders, application], ["folders", "applications"], query);
    assert.equal(result.bestMatch, application);
    assert.deepEqual(result.localItems, [application, ...folders]);
    assert.deepEqual(result.localItems.map(result.displayGroup), ["best", "names", "names", "names"]);
    const partial = { ...application, name: "My " + name, match_tier: "substring" };
    assert.equal(orderResults([partial, ...folders], [], query).bestMatch, folders[0]);
  }
});

test("apps win equal tiers, preserving learned order and saved groups below the winner", () => {
  const other = { ...app, name: "Chat Client", path: "/Applications/Chat Client.app" };
  const prefix = command("Chat Tools");
  const saved = ["files", "commands", "plugin:fixture", "applications"];
  const rows = [weak, prefix, content, app, other, file];
  assert.deepEqual(orderResults(rows, saved, "chat").localItems, [app, file, prefix, other, weak, content]);
  const exact = command("Chat");
  assert.equal(orderResults([...rows, exact], saved, "chat").bestMatch, app);
  assert.equal(orderResults([file, exact], saved, "chat").bestMatch, exact);
  assert.equal(orderResults([prefix, file], saved, "chat").bestMatch, file);
});

test("aliases and instant answers precede the app prefix and web stays separate", () => {
  const alias = { ...command("Shortcut"), exact: true };
  const instant = { kind: "instant", name: "Answer" };
  const web = { kind: "web", name: "Search Web" };
  const title = { ...content, name: "Chat", match_tier: "exact" };
  const result = orderResults([alias, web, weak, instant, app, title], [], "chat");
  assert.deepEqual(result.localItems, [alias, instant, app, title, weak]);
  assert.equal(result.bestMatch, app);
  assert.equal(orderResults([weak, title], [], "chat").bestMatch, title);
  assert.equal(result.webItem, web);
});

test("a partial query promotes every name prefix across groups without requiring a full match", () => {
  const first = { ...file, name: "assessment.md", path: "/2026/assessment.md" };
  const second = { ...file, name: "Assessment notes.md", path: "/2026/Assessment notes.md" };
  const note = { ...content, name: "Assessment summary", match_tier: "prefix" };
  const substring = command("Self Assessment");
  const rows = [substring, weak, content, note, first, second];
  const result = orderResults(rows, ["commands", "files", "plugin:fixture"], "  AsSeSs ");
  assert.deepEqual(result.localItems, [first, second, note, substring, weak, content]);
  assert.deepEqual(result.localItems.map(result.displayGroup),
    ["best", "names", "names", "commands", "commands", "plugin:fixture"]);
});

test("full filenames and prefixes share the promoted group, including shortened provider titles", () => {
  const first = { ...file, name: "assessment.md", path: "/2026/assessment.md", match_tier: "exact" };
  const second = { ...first, path: "/2025/assessment.md" };
  const note = { ...content, name: "assessment", match_tier: "exact" };
  const prefix = command("Assessment.md Tools");
  const rows = [prefix, note, first, second, weak];
  const result = orderResults(rows, ["commands", "files", "plugin:fixture"], "ASSESSMENT.md");
  assert.deepEqual(result.localItems, [first, second, note, prefix, weak]);
  assert.deepEqual(result.localItems.map(result.displayGroup), ["best", "names", "names", "names", "commands"]);
});

test("single click opens files, folders and file-backed results without running commands", () => {
  assert.ok(opensOnClick(file));
  assert.ok(opensOnClick({ ...file, category: "folder" }));
  assert.ok(opensOnClick(content));
  assert.equal(opensOnClick(app), false);
  assert.equal(opensOnClick(weak), false);
});

test("weak matches leave the configured order intact without a Best Match", () => {
  const path = { ...file, name: "readme.md", match_tier: "path" };
  const fuzzy = { ...app, match_tier: "fuzzy" };
  const result = orderResults([weak, content, path, fuzzy], ["files"], "cgt");
  assert.equal(result.bestMatch, undefined);
  assert.deepEqual(result.localItems, [path, weak, content, fuzzy]);
});

test("installed command names lead after explicit actions, including ties with exact apps", () => {
  const alias = { ...command("Shortcut"), exact: true };
  const instant = { kind: "instant", name: "Answer" };
  const installed = { ...command("Atlas"), source: "user" };
  const application = { ...app, name: "Atlas", match_tier: "exact" };
  const result = orderResults([application, alias, instant, installed], ["applications"], " ATLAS ");
  assert.equal(result.bestMatch, installed);
  assert.deepEqual(result.localItems, [alias, instant, installed, application]);
  assert.deepEqual(result.localItems.map(result.displayGroup), ["priority", "priority", "best", "names"]);
});

test("three characters favor an installed command prefix while full app names still win", () => {
  const installed = { ...command("Atlas Tools"), source: "bundled" };
  const application = { ...app, name: "Atlas" };
  const path = { ...file, name: "atlas.md" };
  const rows = [application, path, installed];
  assert.equal(orderResults(rows, [], "at").bestMatch, application);
  assert.equal(orderResults(rows, ["files", "applications"], "atl").bestMatch, installed);
  assert.equal(orderResults([path, installed], ["files"], "atl").bestMatch, installed);
  const exact = { ...application, match_tier: "exact" };
  assert.equal(orderResults([installed, exact], [], "atlas").bestMatch, exact);
});

test("installed keyword and substring matches stay in their groups", () => {
  const keyword = { ...command("New Entry"), source: "user" };
  const substring = { ...command("New Project"), source: "user" };
  const path = { ...file, match_tier: "path" };
  const result = orderResults([keyword, substring, path], ["files"], "proj");
  assert.equal(result.bestMatch, undefined);
  assert.deepEqual(result.localItems, [path, substring, keyword]);
});
