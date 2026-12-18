import assert from "node:assert/strict";
import test from "node:test";
import { displayParent } from "../src/displayPath.ts";

test("compact paths retain the parent and drive root", () => {
  assert.equal(displayParent("/Projects/Holiday Memories/Images"), "/Projects/Holiday Memories");
  assert.equal(displayParent("/Images"), "/");
  assert.equal(displayParent("C:\\Images"), "C:\\");
  assert.equal(displayParent("\\\\?\\C:\\Work\\Images"), "C:\\Work");
});
