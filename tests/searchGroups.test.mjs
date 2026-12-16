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

test("apps win equal tiers, preserving learned order and saved groups below the winner", () => {
  const other = { ...app, name: "Chat Client", path: "/Applications/Chat Client.app" };
  const prefix = command("Chat Tools");
  const saved = ["files", "commands", "plugin:fixture", "applications"];
  const rows = [weak, prefix, content, app, other, file];
  assert.deepEqual(orderResults(rows, saved, "chat").localItems, [app, file, prefix, weak, content, other]);
  const exact = command("Chat");
  assert.equal(orderResults([...rows, exact], saved, "chat").bestMatch, exact);
  assert.equal(orderResults([prefix, file], saved, "chat").bestMatch, file);
});

test("aliases and instant answers precede the winning plugin title and web stays separate", () => {
  const alias = { ...command("Shortcut"), exact: true };
  const instant = { kind: "instant", name: "Answer" };
  const web = { kind: "web", name: "Search Web" };
  const title = { ...content, name: "Chat", match_tier: "exact" };
  const result = orderResults([alias, web, weak, instant, app, title], [], "chat");
  assert.deepEqual(result.localItems, [alias, instant, title, weak, app]);
  assert.equal(result.bestMatch, title);
  assert.equal(result.webItem, web);
});

test("all exact filenames stay ahead of prefixes, including provider rows with shortened titles", () => {
  const first = { ...file, name: "assessment.md", path: "/2026/assessment.md", match_tier: "exact" };
  const second = { ...first, path: "/2025/assessment.md" };
  const note = { ...content, name: "assessment", match_tier: "exact" };
  const prefix = command("Assessment.md Tools");
  const rows = [prefix, note, first, second, weak];
  const result = orderResults(rows, ["commands", "files", "plugin:fixture"], "ASSESSMENT.md");
  assert.deepEqual(result.localItems, [first, second, note, prefix, weak]);
  assert.deepEqual(result.localItems.map(result.displayGroup), ["best", "exact", "exact", "commands", "commands"]);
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
