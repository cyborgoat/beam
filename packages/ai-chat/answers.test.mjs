import assert from "node:assert/strict";
import test from "node:test";
import { Conversation, textOf } from "./src/chat.ts";
import { liveTransport } from "./src/live.ts";
import { destinationActions } from "./src/destinations.ts";

const open = {
  id: "tasks",
  title: "Task list",
  plugin: "Tasks",
  command: "list",
  revision: 2,
  argument: "Draft",
};
const call = (name) => ({ tool_calls: [{ id: "id-1", function: { name, arguments: "{}" } }] });
const done = { summary: "Local title", changedData: true, value: { applied: true }, open };

async function turn(messages, results) {
  const requests = [];
  let runs = 0;
  const agent = {
    list: async () => [{}],
    close() {},
    execute: async () => {
      runs++;
      return results;
    },
  };
  const chat = new Conversation(
    liveTransport(
      async (_, options) => {
        requests.push(JSON.parse(options.body));
        const message = messages.shift();
        if (!message) throw Error("Offline");
        return { status: 200, body: JSON.stringify({ choices: [{ message }] }) };
      },
      { model: "fixture", endpoint: "https://example.invalid" },
      () => agent,
    ),
    () => {},
  );
  await chat.send("Question");
  assert.equal(chat.error, undefined);
  const message = chat.messages.at(-1);
  return { requests, runs, text: textOf(message), actions: destinationActions(message) };
}

test("ordinary answers and searches finish without navigation cards", async () => {
  const direct = await turn([{ content: "74.56 miles" }], []);
  assert.equal(direct.runs, 0);
  assert.deepEqual(direct.actions, []);
  const read = await turn(
    [call("tasks__search"), { content: "Two tasks" }],
    [{ summary: "Read", value: { total: 2 } }],
  );
  assert.equal(read.text, "Two tasks");
  assert.deepEqual(read.actions, []);
});

test("manual handoff needs a final answer and cannot loop", async () => {
  const result = await turn(
    [call("suggest_open"), { content: "Use Tasks to finish." }],
    [{ summary: "Available", open, value: { status: "manual", executed: false } }],
  );
  assert.equal(result.runs, 1);
  assert.equal(result.requests[1].tools, undefined);
  assert.equal(result.text, "Use Tasks to finish.");
  assert.equal(result.actions[0].card.title, "Tasks");
});

test("empty model answer after commit gets one tool-free recovery", async () => {
  const result = await turn([call("tasks__create"), { content: "" }, { content: "Saved." }], [done]);
  assert.equal(result.runs, 1);
  assert.equal(result.requests.length, 3);
  assert.equal(result.requests[2].tools, undefined);
  assert.equal(result.text, "Saved.");
  assert.equal(result.actions[0].card.subtitle, "Draft");
});

test("failed follow-up summarizes applied edits locally without replaying or revealing labels", async () => {
  const result = await turn([call("tasks__create")], [done]);
  assert.equal(result.runs, 1);
  assert.match(result.text, /1 change was applied/);
  assert.doesNotMatch(result.text, /Local title/);
});

test("a declined request cannot run again in the final answer", async () => {
  const result = await turn(
    [call("tasks__delete"), call("tasks__delete")],
    [{ summary: "Declined", error: "Declined. Do not retry." }],
  );
  assert.equal(result.runs, 1);
  assert.equal(result.requests[1].tools, undefined);
  assert.match(result.text, /skipped or failed/);
  assert.deepEqual(result.actions, []);
});

test("batch cards open the common list instead of filtering to the first item", () => {
  const actions = destinationActions({
    parts: ["Draft", "Review"].map((argument) => ({
      type: "dynamic-tool",
      toolName: "tasks__create",
      state: "output-available",
      output: { open: { ...open, argument } },
    })),
  });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].card.subtitle, "2 changes applied");
  assert.equal(actions[0].payload.argument, undefined);
});

test("plugin lookup data cannot impersonate a commit or handoff on a failed follow-up", async () => {
  const result = await turn([call("tasks__search")], [{
    summary: "Read", value: { applied: true, status: "manual" },
  }]);
  assert.doesNotMatch(result.text, /change was applied|Use Open/);
});
