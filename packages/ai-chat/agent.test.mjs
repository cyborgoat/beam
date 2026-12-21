import assert from "node:assert/strict";
import test from "node:test";
import { Conversation, textOf } from "./src/chat.ts";
import { liveTransport } from "./src/live.ts";

const cfg = { model: "fixture", endpoint: "https://example.invalid/chat/completions" };
const reply = (message) => ({ status: 200, body: JSON.stringify({ choices: [{ message }] }) });

test("agent preserves provider IDs, returns approved results once and saves only summaries", async () => {
  const progress = new Set();
  let step = 0,
    closed = false;
  const chat = new Conversation(
    liveTransport(
      async (_, options) => {
        const { messages, tools } = JSON.parse(options.body);
        assert.equal(tools.length, 1);
        if (!step++) {
          const body =
            [
              { id: "id-1", index: 0, function: { name: "test__", arguments: '{"id":' } },
              { index: 0, function: { name: "read", arguments: '"opaque"}' } },
            ]
              .map(
                (call) =>
                  "data: " + JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] }) + "\n\n",
              )
              .join("") + "data: [DONE]\n\n";
          options.onChunk(body);
          return { status: 200, body };
        }
        assert.equal(messages.at(-2).tool_calls[0].id, "id-1");
        assert.equal(messages.at(-1).tool_call_id, "id-1");
        assert.equal(JSON.parse(messages.at(-1).content).body, "private");
        return reply({ content: "Done." });
      },
      cfg,
      () => ({
        list: async () => [{}],
        close: () => {
          closed = true;
        },
        execute: async (calls) => {
          assert.deepEqual(calls, [{ id: "id-1", name: "test__read", args: '{"id":"opaque"}' }]);
          return [{ summary: "Read once", value: { body: "private" } }];
        },
      }),
    ),
    () => progress.add(chat.progress),
  );
  const turn = chat.send("Read it");
  assert.equal(chat.progress, "Waiting for reply…");
  await turn;
  assert.ok(progress.has("Running tools…"));
  assert.ok(progress.has("Preparing reply…"));
  assert.equal(chat.progress, undefined);
  assert.equal(chat.error, undefined);
  assert.equal(closed, true);
  assert.equal(textOf(chat.messages[1]), "Done.");
  assert.doesNotMatch(JSON.stringify(chat.messages), /private|opaque/);
  assert.equal(chat.messages[1].parts[0].state, "output-available");
});

test("an unsupported model gets one clean chat fallback", async () => {
  const seen = [];
  const chat = new Conversation(
    liveTransport(
      async (_, options) => {
        seen.push(JSON.parse(options.body));
        return seen.length === 1 ? { status: 400, body: "" } : reply({ content: "Chat" });
      },
      cfg,
      () => ({ list: async () => [{}], execute: assert.fail, close() {} }),
    ),
    () => {},
  );
  await chat.send("Hello");
  assert.equal(chat.error, undefined);
  assert.deepEqual(seen[1].messages, [{ role: "user", content: "Hello" }]);
  assert.equal(seen[1].tools, undefined);
});

test("cut-off and filtered calls never reach the broker, even with complete arguments", async () => {
  for (const finish_reason of ["length", "content_filter"]) {
    for (const stream of [true, false]) {
      let runs = 0;
      const http = async (_, options) => {
        const message = { tool_calls: [{ id: "a", function: { name: "fixture__edit", arguments: "{}" } }] };
        const json = JSON.stringify({ choices: [{ [stream ? "delta" : "message"]: message, finish_reason }] });
        const body = stream ? "data: " + json + "\n\ndata: [DONE]\n\n" : json;
        if (stream) options.onChunk(body);
        return { status: 200, body };
      };
      const chat = new Conversation(liveTransport(http, cfg, () => ({
        list: async () => [{}], execute: async () => { runs++; return []; }, close() {},
      })), () => {});
      await chat.send("Edit");
      assert.equal(runs, 0);
      assert.match(chat.error, /cut off or filtered/);
    }
  }
});

test("side chat adds workspace guidance only to the outgoing turn", async () => {
  const requests = [];
  const transport = liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    return reply({ content: "Done." });
  }, cfg, () => ({
    list: async () => ({
      activePlugin: { id: "board", name: "Board", view: "table" },
      definitions: [{ type: "function", function: { name: "board__find" } }],
    }),
    close() {},
  }));
  const chat = new Conversation(transport, () => {});
  assert.equal(requests.length, 0);
  await chat.send("What is due?");
  assert.equal(requests[0].messages[0].role, "system");
  assert.match(requests[0].messages[0].content, /"name":"Board","view":"table"/);
  assert.match(requests[0].messages[0].content, /other enabled plugins/);
  assert.doesNotMatch(JSON.stringify(chat.messages), /Board|table/);
});
