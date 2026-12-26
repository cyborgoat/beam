import assert from "node:assert/strict";
import test from "node:test";
import { validCard } from "../src/widgets/contract.ts";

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
