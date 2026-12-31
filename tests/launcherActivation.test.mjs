import assert from "node:assert/strict";
import test from "node:test";
import { createLauncherReset, launcherSelection, PendingOpen } from "../src/launcherActivation.ts";
import { initialIndexStatus, searchFeedback } from "../src/search-client.ts";

test("failed searches suppress folder setup and retries ignore the previous error", () => {
  const search = { term: "report", scope: "all" };
  const index = { ...initialIndexStatus, indexing: false };
  const failed = { search, error: "Search unavailable" };
  assert.deepEqual(searchFeedback(search, failed, index), {
    awaiting: false, error: failed.error, offerFolder: false,
  });
  const retry = { ...search };
  assert.deepEqual(searchFeedback(retry, failed, index), {
    awaiting: true, error: undefined, offerFolder: false,
  });
  const reply = { search: retry, result: { query_id: 2, rows: [], web: null } };
  assert.deepEqual(searchFeedback(retry, reply, index), {
    awaiting: false, error: undefined, offerFolder: true,
  });
});

test("folder setup only appears for file-capable searches without roots", () => {
  function offered(scope, status = {}) {
    const search = { term: "report", scope };
    const result = { query_id: 1, rows: [], web: null };
    return searchFeedback(search, { search, result }, { ...initialIndexStatus, indexing: false, ...status }).offerFolder;
  }
  assert.equal(offered("apps"), false);
  assert.equal(offered("all", { available_scopes: ["all", "apps"] }), false);
  assert.equal(offered("files", { roots: ["/reports"] }), false);
  assert.equal(offered("files", { indexing: true }), false);
  assert.equal(offered("files"), true);
  assert.equal(offered("images"), true);
});

test("only ten continuous seconds hidden reset the launcher", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const reset = t.mock.fn();
  const launcher = createLauncherReset(reset);
  launcher.hide();
  t.mock.timers.tick(9_999);
  launcher.show();
  t.mock.timers.tick(30_000);
  assert.equal(reset.mock.callCount(), 0);

  launcher.hide();
  t.mock.timers.tick(9_999);
  assert.equal(reset.mock.callCount(), 0);
  launcher.hide(); // Duplicate notifications must not extend the timeout.
  t.mock.timers.tick(1);
  assert.equal(reset.mock.callCount(), 1);
  launcher.show();
  assert.equal(reset.mock.callCount(), 1);
});

test("a late return expires the session before opening a new destination", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const stack = ["list", "editor"];
  const launcher = createLauncherReset(() => { stack.length = 0; });
  launcher.hide();
  t.mock.timers.setTime(Date.now() + 60_000); // Sleep without running the timer.
  launcher.show();
  assert.deepEqual(stack, []);
  stack.push("new destination");
  launcher.show();
  t.mock.timers.tick(10_000);
  assert.deepEqual(stack, ["new destination"]);
});

test("a highlighted result still needs two clicks, and each pair opens only once", () => {
  const pending = new PendingOpen();
  const search = { term: "report", scope: "all" };
  assert.equal(pending.take(search, "/report.pdf"), false);
  assert.equal(pending.click(search, "/report.pdf"), false);
  // A refresh can move the selected item without changing its identity.
  assert.equal(pending.take(search, "/report.pdf"), false);
  assert.equal(pending.click(search, "/report.pdf"), true);
  assert.equal(pending.click(search, "/report.pdf"), false);
});

test("switching rows, searches or focus starts a fresh pair of clicks", () => {
  const pending = new PendingOpen();
  const search = { term: "work", scope: "all" };
  assert.equal(pending.click(search, "/Work"), false);
  assert.equal(pending.click(search, "web"), false);
  assert.equal(pending.click(search, "/Work"), false);
  const next = { ...search, scope: "files" };
  assert.equal(pending.click(next, "/Work"), false);
  pending.cancel();
  assert.equal(pending.click(next, "/Work"), false);
  pending.take(next, undefined);
  assert.equal(pending.click(next, "/Work"), false);
});

test("clicks and queued Enter requests cannot trigger each other", () => {
  const pending = new PendingOpen();
  pending.queue(1, null);
  assert.equal(pending.click(1, "command"), false);
  assert.equal(pending.take(1, "command"), false);
  pending.queue(1, "command");
  assert.equal(pending.take(1, "command"), true);
  assert.equal(pending.click(1, "command"), false);
});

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

test("grouped commands require a choice even when Enter precedes the results", () => {
  const group = { id: "reports/list", plugin_match: "grouped" };
  const other = { id: "other/show", plugin_match: "command" };
  const items = [other, group, { ...group, id: "reports/add" }, { path: "/tmp" }];
  const pending = new PendingOpen();
  const query = {};
  pending.queue(query, null);
  const { position, choices } = launcherSelection(items, -1);
  assert.equal(position, -1);
  assert.deepEqual(choices, { first: 1, last: 2 });
  assert.equal(pending.take(query, items[position]?.id), false);
  assert.equal(pending.take(query, "later"), false);
  assert.equal(launcherSelection(items, 2).position, 2);
  assert.equal(launcherSelection([other, group], -1).position, 1);
  assert.equal(launcherSelection([other, other], -1).position, 0);
});
