import test from "node:test";
import assert from "node:assert/strict";
import { activeStage, chatIndicators, formatElapsed, groupActivity } from "../src/plugins/views/chatActivity.ts";

test("tool time shows whole seconds, minutes and hours", () => {
  assert.equal(formatElapsed(999), "00:00");
  assert.equal(formatElapsed(59_999), "00:59");
  assert.equal(formatElapsed(60_000), "01:00");
  assert.equal(formatElapsed(125_000), "02:05");
  assert.equal(formatElapsed(3_599_999), "59:59");
  assert.equal(formatElapsed(3_661_000), "1:01:01");
});

const search = { kind: "tool", name: "Fixture · Search tasks", state: "success", input: "", output: "Read tasks" };
const thought = { kind: "thinking", text: "Checking dates", active: false };

test("the pinned status remains active during Thinking without a duplicate loading footer", () => {
  const status = { kind: "loading", message: "Thinking…" };
  const reply = { role: "assistant", activity: [{ ...thought, active: true }] };
  const view = { stopAction: { id: "stop" }, messages: [reply], status };
  const indicators = chatIndicators(view, true);
  assert.equal(groupActivity(reply.activity).length, 1);
  assert.equal(indicators.progress.label, "Thinking…");
  assert.equal(indicators.status, undefined);

  const waiting = chatIndicators({ ...view, messages: [] }, true);
  assert.equal(waiting.progress.label, status.message);
  assert.equal(waiting.status, undefined);
  const writing = chatIndicators({ ...view, messages: [{ ...reply, activity: [thought] }],
    status: { kind: "loading", message: "Writing response…" } }, true);
  assert.equal(writing.progress.label, "Writing response…");
  assert.equal(writing.status, undefined);
});

test("thinking keeps errors, active tool runs and plugin status visible", () => {
  const status = { kind: "loading", message: "Thinking…" };
  const view = { stopAction: { id: "stop" }, messages: [{ activity: [{ ...thought, active: true }] }], status };
  const run = { count: 1, startedAt: 10, label: "Searching the web…" };
  const error = { kind: "error", message: "Could not save" };
  assert.equal(chatIndicators({ ...view, status: error }, true).status, error);
  assert.equal(chatIndicators(view, true, run).progress.run, run);
  assert.equal(chatIndicators(view, false).status, status);
});

test("only the active step is highlighted, including repeated calls and approval pauses", () => {
  const thinking = groupActivity([{ ...thought, active: true }]);
  assert.equal(activeStage(thinking, { label: "Thinking…" }).target, thinking[0]);
  const pending = { ...search, state: "pending", output: undefined };
  const groups = groupActivity([thought, search, pending]);
  const run = { count: 1, startedAt: 100 };
  const progress = { label: "Running tools…", run };
  assert.equal(activeStage(groups, progress).target, groups[1]);
  assert.equal(groups[1].count, 2);
  const batch = groupActivity([pending, { ...pending, name: "Another tool" }]);
  assert.equal(activeStage(batch, { ...progress, run: { ...run, count: 2 } }).target, undefined);
  const applying = { ...run, label: "Applying 1 change…" };
  const paused = { ...applying, pausedAt: 1200 };
  assert.deepEqual(activeStage(groups, { ...progress, run: paused }),
    { label: "Waiting for your approval", paused: true, run: paused });
  assert.equal(activeStage(groups, { ...progress, run: applying }).label, applying.label);
  const question = activeStage(groups, { ...progress, run: { ...paused, question: {} } });
  assert.equal(question.label, "Waiting for your input");
  assert.equal(question.paused, true);
  const writing = activeStage(groupActivity([thought, search]), { label: "Writing response…" });
  assert.equal(writing.target, undefined);
  assert.equal(writing.label, "Writing response…");
});

test("repeated calls keep their count and share a single visible result and thinking row", () => {
  const parts = [thought, search, search, thought, { ...thought, text: "Checking lists", active: true }];
  const [thinking, tool, ...rest] = groupActivity(parts);
  assert.deepEqual(thinking, { kind: "thinking", active: true, stages: [
    { after: undefined, text: "Checking dates" }, { after: search.name, text: "Checking dates" }, { after: search.name, text: "Checking lists" },
  ] });
  assert.equal(tool.count, 2);
  assert.deepEqual(tool.details, [search]);
  assert.equal(rest.length, 0);
  assert.equal(parts.length, 5);
});

test("different results and failures stay inspectable, even across intervening tools", () => {
  const failure = { ...search, state: "error", output: "Could not read" };
  const other = { ...search, name: "Example · Search records" };
  const pending = { ...search, state: "pending", output: undefined };
  const second = { ...search, input: "Work", output: "Read work tasks" };
  const [tasks, notes] = groupActivity([search, other, failure, pending, second]);
  assert.equal(tasks.count, 4);
  assert.equal(tasks.failed, 1);
  assert.equal(tasks.pending, 1);
  assert.deepEqual(tasks.details, [search, failure, pending, second]);
  assert.deepEqual(notes.details, [other]);
});
