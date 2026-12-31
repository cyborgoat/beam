import assert from "node:assert/strict";
import test from "node:test";
import { markdownIndent, listEdit } from "../src/plugins/markdownIndent.ts";

function edit(value, start, end, outdent = false) {
  const next = markdownIndent(value, start, end, outdent);
  if (!next) return [value, start, end];
  return [value.slice(0, next.from) + next.text + value.slice(next.to), next.start, next.end];
}

test("Tab inserts a literal tab at the caret and Shift+Tab removes a leading indent", () => {
  assert.deepEqual(edit("a😀b", 3, 3), ["a😀\tb", 4, 4]);
  assert.deepEqual(edit("", 0, 0), ["\t", 1, 1]);
  assert.deepEqual(edit("\tabc", 2, 2, true), ["abc", 1, 1]);
  assert.deepEqual(edit("    abc", 2, 2, true), ["abc", 0, 0]);
  assert.deepEqual(edit("abc", 1, 1, true), ["abc", 1, 1]);
});

test("Indent only touched lines and keep the selection anchored to text", () => {
  const original = ["one\ntwo\nthree", 1, 8];
  const indented = edit(...original);
  assert.deepEqual(indented, ["\tone\n\ttwo\nthree", 2, 10]);
  assert.deepEqual(edit(...indented, true), original);
  assert.deepEqual(edit("\nabc", 0, 1), ["\t\nabc", 1, 2]);
  assert.deepEqual(edit("abc", 0, 2), ["\tabc", 1, 3]);
  assert.deepEqual(edit("  a\n\tb\nc", 0, 8, true), ["a\nb\nc", 0, 5]);
});

function key(value, key, shift = false) {
  const edit = listEdit(value, value.length, key, shift);
  return edit ? value.slice(0, edit.from) + edit.text + value.slice(edit.to) : value;
}

test("list continuation and repeated indentation remain structural", () => {
  const sibling = key("- Parent", "Enter");
  assert.equal(sibling, "- Parent\n- ");
  const child = key(sibling, "Tab");
  assert.equal(child, "- Parent\n  - ");
  const nested = key(child, "Tab");
  assert.equal(nested, "- Parent\n  - - ");
  assert.equal(key(nested, "Tab", true), child);
  assert.equal(key(child, "Tab", true), sibling);
  assert.equal(key(nested + "Child", "Enter"), nested + "Child\n    - ");
  assert.equal(key("9. [x] Task", "Enter"), "9. [x] Task\n10. [ ] ");
  assert.equal(key("- [ ] ", "Enter"), "");
  assert.equal(key("- A", "Enter", true), "- A  \n  ");
  assert.equal(key("```md\n- A", "Enter"), "```md\n- A");
});
