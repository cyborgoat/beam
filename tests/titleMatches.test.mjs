import assert from "node:assert/strict";
import test from "node:test";
import { titleMatches } from "../src/titleMatches.ts";

test("launcher marks entire graphemes and only complete title matches", () => {
  const matches = (s, query) => titleMatches(s, query).map(r => s.slice(r.start, r.end));
  assert.deepEqual(matches("QuickNotes", "qn"), ["Q", "N"]);
  assert.deepEqual(matches("Messages", "msg"), ["M", "s", "g"]);
  assert.deepEqual(matches("☕ Cafe\u0301", "café"), ["Cafe\u0301"]);
  assert.deepEqual(matches("C++", "C++"), ["C++"]);
  assert.deepEqual(matches("Board", "cards"), []);
});
