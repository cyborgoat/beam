import assert from "node:assert/strict";
import test from "node:test";
import { opensOnClick, orderResults } from "../src/searchGroups.ts";
import { displayParent } from "../src/displayPath.ts";

const command = { kind: "command", name: "Settings", source: "builtin", group: "Beam", exact: false, match_tier: "exact" };
const app = { name: "System Settings", category: "app", path: "/Applications/System Settings.app", match_tier: "word" };
const folder = { name: "settings", path: "/settings", category: "folder", match_tier: "exact" };
const file = { name: "settings.md", path: "/settings.md", category: "text", match_tier: "prefix" };

test("strong app titles lead commands, folders and files", () => {
  for (const match_tier of ["exact", "word", "word_prefix", "prefix", "abbreviation", "typo"]) {
    const application = { ...app, match_tier };
    const folders = Array.from({ length: 10 }, (_, i) => ({ ...folder, path: "/" + i + "/settings" }));
    const result = orderResults([command, file, ...folders, application]);
    assert.deepEqual(result.localItems, [application, command, ...folders, file]);
    assert.equal(result.bestMatch, application);
    assert.deepEqual(result.localItems.slice(0, 3).map(result.displayGroup), ["best", "commands", "folders"]);
  }
});

test("installed commands use the same title priority as built-ins", () => {
  for (const source of ["user", "bundled", "builtin"]) {
    const installed = { ...command, source, match_tier: "prefix" };
    assert.equal(orderResults([installed, app]).bestMatch, app);
    assert.equal(orderResults([folder, installed]).bestMatch, installed);
    assert.equal(orderResults([{ ...installed, match_tier: "path" }, folder]).bestMatch, folder);
  }
});

test("automatic ranking preserves learned order within each match group", () => {
  const other = { ...app, path: "/Other.app" };
  const weak = { ...command, match_tier: "path" };
  const result = orderResults([weak, command, other, app, folder, file]);
  assert.deepEqual(result.localItems, [other, app, command, folder, file, weak]);
  assert.equal(result.bestMatch, other);
});

test("weak matches yield to clear names and do not create a best match", () => {
  for (const match_tier of ["substring", "path", "fuzzy"]) {
    const incidental = { ...app, match_tier };
    const keyword = { ...command, match_tier: "path" };
    const qualified = { ...file, match_tier: "qualified_exact" };
    assert.deepEqual(orderResults([keyword, incidental, qualified]).localItems, [qualified, incidental, keyword]);
    assert.equal(orderResults([incidental, command]).bestMatch, command);
    assert.equal(orderResults([keyword, incidental]).bestMatch, undefined);
  }
});

test("explicit aliases and instant answers stay first and the web action stays separate", () => {
  const alias = { ...command, exact: true };
  const instant = { kind: "instant", name: "Answer" };
  const web = { kind: "web", name: "Search Web" };
  const result = orderResults([alias, web, instant, app, folder]);
  assert.deepEqual(result.localItems, [alias, instant, app, folder]);
  assert.equal(result.bestMatch, app);
  assert.equal(result.webItem, web);
});

test("single click opens files and folders without running commands", () => {
  for (const row of [file, folder]) assert.ok(opensOnClick(row));
  for (const row of [command, app]) assert.equal(opensOnClick(row), false);
});

test("compact paths retain the parent and drive root", () => {
  assert.equal(displayParent("/Projects/Holiday Memories/Images"), "/Projects/Holiday Memories");
  assert.equal(displayParent("/Images"), "/");
  assert.equal(displayParent("C:\\Images"), "C:\\");
  assert.equal(displayParent("\\\\?\\C:\\Work\\Images"), "C:\\Work");
});
