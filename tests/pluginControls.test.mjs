import test from "node:test";
import assert from "node:assert/strict";
import { selectRows, resolveBatchActions } from "../src/plugins/batchSelection.ts";
import { calendarRows, sectionItems } from "../src/plugins/views/calendarRows.ts";
import { generatePassword, groups } from "../src/plugins/views/password.ts";

test("calendar keyboard ordering follows the visible date sections", () => {
  const view = { date: "2026-12-31", events: ["2027-01-01", "2026-12-01", "2026-12-31"].map(date => ({ date })) };
  assert.deepEqual(calendarRows(view), [view.events[2]]);
  assert.deepEqual(calendarRows({ ...view, agenda: true }), [view.events[2], view.events[0]]);
});

test("collapsed rows stay out of selection and expanded calendar rows follow the dated agenda", () => {
  const disclosure = { expanded: false, toggleActionId: "toggle" };
  const date = "2026-12-31";
  const finished = { date, completed: true };
  const upcoming = { date: "2027-01-01" };
  const view = { date, agenda: true, events: [finished, upcoming, { date: "2026-12-01", completed: true }],
    completedSection: { title: "Archive", disclosure } };
  const section = { items: [finished], disclosure };
  assert.deepEqual(sectionItems(section), []);
  assert.deepEqual(calendarRows(view), [upcoming]);
  disclosure.expanded = true;
  assert.deepEqual(sectionItems(section), [finished]);
  assert.deepEqual(calendarRows(view), [upcoming, finished]);
});

test("generator respects length, groups and ambiguous character exclusions", () => {
  for (const size of [8, 20, 128]) {
    const result = generatePassword(size, Object.keys(groups), true);
    assert.equal(result.length, size);
    assert.doesNotMatch(result, /[Il1O0o]/);
    for (const set of Object.values(groups)) assert.ok([...result].some(c => set.includes(c)));
  }
  assert.match(generatePassword(16, ["Numbers"], false), /^\d{16}$/);
  assert.throws(() => generatePassword(7, ["Numbers"], false));
  assert.throws(() => generatePassword(20, [], false));
});

test("batch selection targets eligible visible rows in display order", () => {
  const rows = ["a", "b", "c", "d"].map(id => ({ id, completed: id === "b" }));
  const range = selectRows(rows, "c", undefined, "a", { shiftKey: true });
  assert.deepEqual([...range.ids], ["a", "b", "c"]);
  const pair = selectRows(rows, "a", range, "c", { metaKey: true });
  assert.deepEqual([...pair.ids], ["a", "b"]);
  const actions = [
    { id: "open", label: "Open ({count})", completed: true, keybinding: "mod+Enter" },
    { id: "close", label: "Close ({count})", completed: false, keybinding: "mod+Enter" },
    { id: "remove", label: "Remove", confirmation: { title: "Remove {count}?", description: "", confirmLabel: "OK" } },
  ];
  const result = resolveBatchActions(actions, rows, new Set(["b", "missing", "a"]));
  assert.deepEqual(result.map(item => item.itemIds), [["b"], ["a"], ["a", "b"]]);
  assert.equal(result[1].action.keybinding, undefined);
  assert.equal(result[2].action.confirmation.title, "Remove 2?");
  assert.equal(resolveBatchActions(actions, rows, new Set(["d"]))[0].action.label, "Close (1)");
});
