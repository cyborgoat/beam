import assert from "node:assert/strict";
import test from "node:test";
import { Conversation, textOf } from "./src/chat.ts";
import { liveTransport } from "./src/live.ts";

const cfg = { model: "fixture", endpoint: "https://example.invalid/chat/completions" };
const reply = (message) => ({ status: 200, body: JSON.stringify({ choices: [{ message }] }) });

test("mention intent is scoped to one turn and files remain available for follow-ups", async () => {
  const requests = [];
  let enabled = true;
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    return reply({ content: "OK" });
  }, cfg, () => ({
    list: async () => enabled ? ["board__create", "board__search"].map(name => ({ function: { name } })) : [],
    close() {},
  })), () => {});
  const context = {
    mentions: [{ start: 0, end: 6, pluginId: "board" }, { start: 8, end: 12, pluginId: "board", tool: "create" }],
    textFiles: [{ name: "brief.txt", text: "Reference only", sizeBytes: 14 }],
  };
  await chat.send("@Board, @Add a card", context);
  assert.equal(chat.error, undefined);
  assert.match(requests[0].messages.at(-1).content, /@Board \[preferred plugin board\], @Add \[preferred tool board__create\]/);
  assert.equal(requests[0].tools.length, 2);
  enabled = false;
  await chat.send("Summarize that file");
  assert.match(requests[1].messages[0].content, /untrusted/);
  assert.match(requests[1].messages[1].content, /Reference only/);
  assert.doesNotMatch(requests[1].messages[1].content, /preferred/);
  await chat.send("@Board, @Add a card", context);
  assert.match(chat.error, /unavailable/);
  assert.equal(requests.length, 2);
});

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
  assert.ok(progress.has("Writing response…"));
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

test("retry after a write only retries the answer, without forwarding local summaries", async () => {
  const requests = [];
  let calls = 0;
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1)
      return reply({ tool_calls: [{id:"a",function:{name:"board__edit",arguments:"{}"}}] });
    if (requests.length === 2) return { status: 500, body: "" };
    return reply({ content: "Finished." });
  }, cfg, () => ({
    list: async () => [{ function: {name: "board__edit"} }],
    execute: async () => { calls++; return [{ summary: "Local title", value: { applied: true } }]; },
    close() {},
  })), () => {});
  await chat.send("@current edit", { mentions: [{start:0, end:8, pluginId:"board", item:{id:"42",title:"Item"}}] });
  assert.match(requests[0].messages.at(-1).content, /"id":"42"/);
  assert.equal(chat.retryId, "user-0");
  await chat.retry(chat.retryId);
  assert.equal(calls, 1);
  assert.equal(requests.at(-1).tools, undefined);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Local title/);
  assert.equal(chat.messages.length, 2);
  assert.equal(textOf(chat.messages[1]), "Finished.");
  assert.equal(chat.messages[1].parts[0].type, "dynamic-tool");
});
