import assert from "node:assert/strict";
import test from "node:test";
import { splitControls } from "../src/plugins/transformControls.ts";
import { validMessage } from "../packages/plugin-sdk/src/protocol.ts";

const choice = id => ({ kind: "combobox", id, label: id, value: "x", options: [{ value: "x", label: "X" }] });
const input = choice("first");
const result = choice("second");
const between = {
  kind: "action", disabled: true,
  action: { id: "custom", label: "切换", payload: { n: 5 },
    confirmation: { title: "Continue?", description: "Change both fields", confirmLabel: "OK" } },
};
const view = { kind: "transform", layout: "split", title: "Fixture", value: "", result: {} };

test("split controls preserve v1 actions and choices without reserved IDs", () => {
  const payload = { ...view, controls: [input, between, result] };
  assert.ok(validMessage({ type: "render", view: payload }));
  assert.deepEqual(splitControls(payload), { input, result, between });
  assert.deepEqual(splitControls({ ...view, controls: [input, result] }), { input, result, between: undefined });
});

test("single, stacked and mixed controls keep their toolbar", () => {
  for (const controls of [undefined, [input], [between, input], [input, choice("extra"), result],
    [input, between, result, between], [{ ...input, kind: "tabs" }, result]]) {
    assert.equal(splitControls({ ...view, controls }), undefined);
  }
  assert.equal(splitControls({ ...view, controls: [input, result], layout: "stacked" }), undefined);
});
