import assert from "node:assert/strict";
import test from "node:test";
import { PendingOpen } from "../src/launcherActivation.ts";

test("fast Enter uses the latest highlight once, including before the first results", () => {
  const pending = new PendingOpen();
  const search = { term: "edit", scope: "all" };
  pending.queue(search, null);
  pending.queue(search, null);
  assert.equal(pending.take(search, "/Editor.app"), true);
  assert.equal(pending.take(search, "/Editor.app"), false);
});

test("a pending explicit choice can move in the list but cannot be replaced", () => {
  const pending = new PendingOpen();
  const search = { term: "work", scope: "files" };
  pending.queue(search, "/Work");
  assert.equal(pending.take(search, "/Work"), true);
  pending.queue(search, "/Work/report.md");
  assert.equal(pending.take(search, "/Work"), false);
  assert.equal(pending.take(search, "/Work/report.md"), false);
});

test("changing searches, including returning to the same text, invalidates Enter", () => {
  const pending = new PendingOpen();
  const search = { term: "work", scope: "all" };
  for (const next of [{ ...search, term: "works" }, { ...search, scope: "apps" }, { ...search }]) {
    pending.queue(search, null);
    assert.equal(pending.take(next, "/Work"), false);
  }
});

test("cancelled actions, empty results and superseded worker events never activate a row", () => {
  const pending = new PendingOpen();
  pending.queue(1, null);
  pending.cancel();
  assert.equal(pending.take(1, "entry"), false);
  pending.queue(2, null);
  assert.equal(pending.take(2, undefined), false);
  assert.equal(pending.take(2, "entry"), false);
  pending.queue(3, null);
  assert.equal(pending.take(4, "entry"), false);
});

test("late command responses cannot reopen cancelled or superseded searches", () => {
  const pending = new PendingOpen();
  const first = pending.beginCommand();
  assert.equal(first(), true);
  pending.cancel();
  assert.equal(first(), false);
  const second = pending.beginCommand();
  const current = pending.beginCommand();
  assert.equal(second(), false);
  assert.equal(current(), true);
});
