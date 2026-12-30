import assert from "node:assert/strict";
import test from "node:test";
import { availableUpdates, reserveDownloads, updateSummary } from "../src/plugins/updates.ts";

const installed = (id, extra) => ({ id, source: "user", version: "1.0.0", enabled: true, ...extra });
const update = id => ({ id, name: id.toUpperCase(), action: "Update", version: "1.1.0" });

test("direct downloads and Update All reserve only idle plugins and allow independent retries", () => {
  const active = new Set();
  const [one, two, three] = ["one", "two", "three"].map(update);
  assert.deepEqual(reserveDownloads(active, [one]), [one]);
  assert.deepEqual(reserveDownloads(active, [one, two, three, two]), [two, three]);
  assert.deepEqual(reserveDownloads(active, [three]), []);
  active.delete(two.id);
  assert.deepEqual(reserveDownloads(active, [one, two]), [two]);
});

test("bulk updates use installed matches with a current catalog update action", () => {
  const modules = [
    installed("one"), installed("two", { enabled: false }), installed("builtin", { source: "builtin" }),
    installed("current", { version: "1.1.0" }), installed("older"), installed("new"),
  ];
  const catalog = [
    update("one"), update("two"), update("builtin"), update("current"), update("removed"),
    { ...update("older"), action: null }, { ...update("new"), action: "Install" },
  ];
  assert.deepEqual([...availableUpdates(modules, catalog).keys()], ["one", "two"]);
  assert.equal(availableUpdates(modules, []).size, 0);
  assert.equal(availableUpdates(modules, [update("two")]).size, 1);
});

test("the summary keeps failed IDs for retry and separates declined or stale updates", () => {
  const entries = ["one", "two", "three"].map(update);
  assert.deepEqual(updateSummary(entries, { updated: 1, skipped: 1, failures: { two: "Offline" } }), {
    label: "1 updated · 1 skipped · 1 failed",
    failed: [{ id: "two", name: "TWO", message: "Offline" }],
  });
  assert.deepEqual(updateSummary(entries, { updated: 3, skipped: 0, failures: {} }),
    { label: "3 updated", failed: [] });
});

test("a rename offers one update on the old installation and downloads the new ID", () => {
  const next = { ...update("new"), previousId: "old", legacyIds: ["original"] };
  assert.equal(availableUpdates([installed("original")], [next]).get("original"), next);
  const updates = availableUpdates([installed("old")], [next]);
  assert.deepEqual([...updates.keys()], ["old"]);
  assert.equal(updates.get("old").id, "new");
  assert.equal(availableUpdates([installed("new", { version: next.version })], [next]).size, 0);
});
