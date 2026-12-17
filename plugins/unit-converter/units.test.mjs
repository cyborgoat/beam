import test from "node:test";
import assert from "node:assert/strict";
import { calculate, convert, editInput, selectUnit, unitName, units } from "./src/units.ts";

test("converts compatible units and rejects invalid measurements", () => {
  for (const [query, value] of [
    ["180 cm to ft", "5.905511811"], ["1 inch in cm", "2.54"], ["32 °F to C", "0"],
    ["-40 c to f", "-40"], ["1 GiB to MiB", "1024"], ["1 km2 to m²", "1000000"],
  ]) assert.equal(convert(query)?.results[0].number, value);
  assert.ok(convert("2 kg").results.length > 1);
  assert.equal(convert("1 kg to km"), undefined);
  assert.equal(convert("1e999 kg"), undefined);
});

test("selectors and expressions share the same units and amount", () => {
  const state = editInput({ input: "", from: "cm", to: "ft" }, "72 F to C");
  assert.equal(state.from, "°F");
  assert.equal(state.to, "°C");
  assert.equal(calculate(state, 4).results[0].number, "22.22");
  const reverse = selectUnit(state, "swap");
  assert.deepEqual(reverse, { input: "72", from: "°C", to: "°F" });
  assert.equal(calculate(reverse, 10).results[0].number, "161.6");
  const mass = selectUnit(reverse, "from", "kg");
  assert.equal(mass.to, "all");
  assert.deepEqual(selectUnit(mass, "swap"), mass);
  assert.equal(calculate(selectUnit(mass, "to", "g"), 5).results[0].number, "72000");
  assert.equal(editInput(reverse, "5 kg").to, "all");
  assert.equal(calculate(editInput(reverse, "5 kg to ft"), 10), undefined);
  for (const group of Object.values(units)) {
    for (const from of Object.keys(group)) {
      assert.ok(unitName(from));
      assert.equal(calculate({ from, to: "all", input: "1" }, 10).results.length, Object.keys(group).length - 1);
    }
  }
});
