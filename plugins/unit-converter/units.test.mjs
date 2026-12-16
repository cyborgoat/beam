import test from "node:test";
import assert from "node:assert/strict";
import { convert } from "./src/units.ts";

test("converts compatible units and rejects invalid measurements", () => {
  for (const [query, value] of [
    ["180 cm to ft", "5.905511811"], ["1 inch in cm", "2.54"], ["32 °F to C", "0"],
    ["-40 c to f", "-40"], ["1 GiB to MiB", "1024"], ["1 km2 to m²", "1000000"],
  ]) assert.equal(convert(query)?.results[0].number, value);
  assert.ok(convert("2 kg").results.length > 1);
  assert.equal(convert("1 kg to km"), undefined);
  assert.equal(convert("1e999 kg"), undefined);
});
