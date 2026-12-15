import assert from "node:assert/strict";
import test from "node:test";
import { validMessage } from "./src/protocol.ts";

const render = view => validMessage({ type: "render", view });
test("legacy and rich details use v1", () => {
  const detail = { kind: "detail", title: "Doc", metadata: [], body: "Hello" };
  assert.ok(render(detail));
  assert.ok(render({ ...detail, bodyFormat: "code", language: "ts", lineNumbers: true }));
  assert.ok(render({ ...detail, bodyFormat: "markdown", status: { kind: "loading", message: "Loading" } }));
  for (const invalid of [{ bodyFormat: "html" }, { lineNumbers: 1 }, { status: { kind: "error" } }]) {
    assert.equal(render({ ...detail, ...invalid }), false);
  }
});
test("plugin height hints must be positive finite numbers", () => {
  const view = { kind: "list", sections: [] };
  assert.ok(render(view));
  assert.ok(render({ ...view, preferredHeight: 600 }));
  for (const preferredHeight of [0, -1, Infinity, NaN, "600px"]) {
    assert.equal(render({ ...view, preferredHeight }), false);
  }
});
test("document layout is optional and validated", () => {
  const form = { kind: "form", title: "Draft", editor: true, submitLabel: "Save", submitActionId: "save",
    fields: [{ kind: "textarea", label: "Text", id: "body", value: "" }] };
  assert.ok(render(form));
  assert.ok(render({ ...form, layout: "document" }));
  assert.equal(render({ ...form, layout: "unknown" }), false);
});
test("select fields require valid icon options", () => {
  const form = icon => render({ kind: "form", title: "Settings", submitLabel: "Save", submitActionId: "save",
    fields: [{ kind: "select", id: "badge", label: "Badge", style: "icons", value: "link",
      options: [{ value: "link", label: "Link", icon }] }] });
  assert.ok(form("link"));
  assert.equal(form({}), false);
});
