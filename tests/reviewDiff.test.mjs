import assert from "node:assert/strict";
import test from "node:test";
import { diffLines, diffValues, expandedRows, fragments, previewRows } from "../src/ai/reviewDiff.ts";

test("edits keep context and mark only the changed words, including Chinese and checklists", () => {
  const rows = diffLines("Plan\nMeet Friday morning\nEnd", "Plan\nMeet Monday morning\nEnd");
  assert.deepEqual(rows.map(row => row.kind), ["same", "remove", "add", "same"]);
  const marked = row => fragments(row, true).filter(p => p.changed).map(p => p.text).join("");
  assert.equal(marked(rows[1]), "Friday");
  assert.equal(marked(rows[2]), "Monday");
  assert.deepEqual(diffLines("时间 星期一", "时间 星期三").map(marked).map(s => s.at(-1)), ["一", "三"]);
  assert.deepEqual(diffLines("☐ Send", "☑ Send").map(marked), ["☐", "☑"]);
  assert.deepEqual(diffValues(["a", "b"], ["b", "c"]).map(row => row.kind), ["remove", "same", "add"]);
});

test("the compact preview includes a late edit and the full view preserves every line", () => {
  const common = "Heading\n".repeat(100) + "unchanged ".repeat(80);
  const original = common + "old text\n\nfooter\n";
  const proposed = common + "new text\n\nfooter\n";
  const rows = diffLines(original, proposed);
  const { preview, expandable } = previewRows(rows);
  assert.ok(expandable);
  assert.ok(preview.length <= 7);
  const compact = preview.flatMap(row => fragments(row, false)).map(p => p.text).join("");
  assert.match(compact, /old text.*new text/);
  const side = omit => rows.filter(row => row.kind !== omit)
    .map(row => fragments(row, true).map(part => part.text).join("")).join("\n");
  assert.equal(side("add"), original);
  assert.equal(side("remove"), proposed);
});

test("empty bodies and large replacements preserve the source and proposal", () => {
  assert.deepEqual(diffLines("", "created").map(row => row.kind), ["add"]);
  assert.deepEqual(diffLines("removed", "").map(row => row.kind), ["remove"]);
  assert.deepEqual(diffLines("", ""), []);
  const before = Array.from({ length: 800 }, (_, i) => "a" + i);
  const after = before.map(line => "b" + line);
  const rows = diffLines(before.join("\n"), after.join("\n"));
  assert.deepEqual(rows.filter(row => row.kind === "remove").map(row => row.value), before);
  assert.deepEqual(rows.filter(row => row.kind === "add").map(row => row.value), after);
  assert.deepEqual(expandedRows(rows), [
    { kind: "remove", value: before.join("\n") }, { kind: "add", value: after.join("\n") },
  ]);
});
