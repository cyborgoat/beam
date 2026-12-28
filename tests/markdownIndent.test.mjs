import assert from "node:assert/strict";
import test from "node:test";
import { markdownIndent } from "../src/plugins/markdownIndent.ts";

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
