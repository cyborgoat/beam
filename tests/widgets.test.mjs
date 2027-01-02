import assert from "node:assert/strict";
import test from "node:test";
import { choose, validCard } from "../src/widgets/contract.ts";

test("desktop cards support bounded rows, text and progress and exclude sensitive forms", () => {
  const row = { id: "a", title: "Entry", complete: { label: "Check" }, open: { commandId: "open", label: "Open" } };
  assert.ok(validCard({rows:[row], progress:0.4, summary:"One item"}));
  assert.ok(validCard({text:"Ready"}));
  for (const bad of [{rows:[row,row]}, {progress:NaN}, {progress:1.1}, {text:""},
    {rows:[{...row,complete:true}]}, {rows:[{...row,open:{url:"file:///private"}}]},
    {rows:[row],sensitiveSession:true}, {text:"Hidden", fields:[{kind:"password"}]}]) {
    assert.equal(validCard(bad),false);
  }
});

test("widget worker handles only its declared card and returns no error details", async t => {
  const { defineWidget } = await import("../packages/plugin-sdk/src/widgets.ts");
  let receive;
  const replies = [];
  const { addEventListener, postMessage } = globalThis;
  t.after(() => Object.assign(globalThis, { addEventListener, postMessage }));
  globalThis.addEventListener = (name, fn) => { if (name === "message") receive = fn; };
  globalThis.postMessage = message => replies.push(message);
  defineWidget("sample", {
    render: ({ record }) => ({ text: record }),
    complete: (_, id) => {
      if (id !== "a") throw Error("private data");
      return "done";
    },
  });
  const data = { type: "beam.widget", id: "sample", context: { record: "Ready" } };
  receive({ data: { ...data, id: "other" } });
  receive({ data: { ...data, type: "mount" } });
  receive({ data });
  receive({ data: { ...data, rowId: "a" } });
  receive({ data: { ...data, rowId: "b" } });
  assert.deepEqual(replies, [
    { type: "beam.widget.result", view: { text: "Ready" } },
    { type: "beam.widget.result", record: "done" },
    { type: "beam.widget.error" },
  ]);
});

test("widget pages bound scrollable rows and reject unsupported actions", () => {
  const rows = Array.from({length: 40}, (_, i) => ({ id: String(i), title: "Sample" }));
  assert.ok(validCard({ rows, hasMore: true }));
  assert.equal(validCard({ rows: [], hasMore: true }), false);
  assert.equal(validCard({ rows: [...rows, {id:"x", title:"Extra"}] }), false);
  assert.equal(validCard({ rows: [{ ...rows[0], remove: {label:"Delete", confirm:"Remove item?"} }] }), false);
});

test("widget menus validate selections and toggle filters independently of sort order", () => {
  const options = ["a", "b"].map(value => ({ value, label: value.toUpperCase() }));
  const filter = { kind: "filter", id: "scope", label: "Sources", allLabel: "All", options, selected: ["a"] };
  const sort = { kind: "sort", id: "order", label: "Order", options, selected: ["b"] };
  assert.ok(validCard({ text: "Empty", controls: [filter, sort] }));
  assert.deepEqual(choose(filter, 2), ["a", "b"]);
  assert.deepEqual(choose(filter, 1), []);
  assert.deepEqual(choose(filter, 0), []);
  assert.deepEqual(choose(sort, 0), ["a"]);
  assert.equal(choose(sort, 2), undefined);
  for (const controls of [[sort, sort], [{ ...filter, selected: ["x"] }], [{ ...sort, selected: [] }],
      [{ ...filter, options: [options[0], options[0]] }], [{ ...filter, selected: ["a", "a"] }]]) {
    assert.equal(validCard({ text: "Empty", controls }), false);
  }
});

test("month widgets require one bounded command link per real day", () => {
  const open = { commandId: "view", label: "Open day" };
  const days = Array.from({ length: 29 }, (_, i) => ({
    date: "2024-02-" + String(i + 1).padStart(2, "0"), colors: ["#aa2200"], open,
  }));
  const month = { value: "2024-02", days };
  assert.ok(validCard({ month }));
  assert.ok(!validCard({ month, rows: [] }));
  assert.ok(!validCard({ month: { ...month, days: days.slice(1) } }));
  for (const bad of [{ open: { url: "file:///test" } }, { colors: ["red"] }, { date: "2024-02-31" }]) {
    assert.ok(!validCard({ month: { ...month, days: [...days.slice(0,-1), { ...days.at(-1), ...bad }] } }));
  }
});

test("a collapsible section starts at an absolute row index, including on a later page", () => {
  const rows = [{ id: "one", title: "Item" }];
  const card = start => ({ rows, hasMore: true, trailingSection: { label: "More", start } });
  assert.ok(validCard(card(0)));
  assert.ok(validCard(card(40)));
  for (const start of [-1, 1.5, "0", Infinity]) assert.equal(validCard(card(start)), false);
  assert.equal(validCard({ ...card(0), trailingSection: { label: " ", start: 0 } }), false);
  assert.equal(validCard({ text: "Text", trailingSection: card(0).trailingSection }), false);
});

test("leading labels are bounded and only support RGB markers", () => {
  const card = leading => validCard({ rows: [{ id: "item", title: "Item", leading }] });
  assert.ok(card({ label: "08:30", color: "#1188ff" }));
  assert.ok(card({ label: "A" }));
  for (const bad of [{ label: "" }, { label: "A", color: "red" }, { label: "A".repeat(17) }, { label: "A", url: "file:" }])
    assert.equal(card(bad), false);
});
