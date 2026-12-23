import test from "node:test";
import assert from "node:assert/strict";
import { calendarRows } from "../src/plugins/views/calendarRows.ts";
import { generatePassword, groups } from "../src/plugins/views/password.ts";

test("calendar keyboard ordering follows the visible date sections", () => {
  const view = { date: "2026-12-31", events: ["2027-01-01", "2026-12-01", "2026-12-31"].map(date => ({ date })) };
  assert.deepEqual(calendarRows(view), [view.events[2]]);
  assert.deepEqual(calendarRows({ ...view, agenda: true }), [view.events[2], view.events[0]]);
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
