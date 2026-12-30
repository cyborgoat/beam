import assert from "node:assert/strict";
import test from "node:test";
import { Conversation, textOf, remainingBytes } from "./src/chat.ts";
import { liveTransport } from "./src/live.ts";
import { suspicious } from "./src/recovery.ts";
import { restoreMessages } from "./src/privacy.ts";

const config = { endpoint: "https://example.invalid", model: "fixture" };
const json = (content, finish_reason = "stop", tool_calls) => ({
  status: 200, body: JSON.stringify({ choices: [{ message: { content, tool_calls }, finish_reason }] }),
});
const stream = (content, finish_reason) => ({ status: 200, body:
  "data: " + JSON.stringify({ choices: [{ delta: { content }, finish_reason }] }) + "\n\ndata: [DONE]\n\n" });
const overflow = { status: 400, body: JSON.stringify({ error: { code: "context_length_exceeded", message: "private" } }) };
function fixture(responses, agent) {
  const requests = [], stages = new Set();
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    const response = responses.shift();
    if (typeof response === "function") return response(options);
    if (response?.body.startsWith("data:")) {
      for (let i = 0; i < response.body.length; i += 5) options.onChunk(response.body.slice(i, i+5));
    }
    return response;
  }, config, agent && (() => agent)), () => stages.add(chat.progress));
  return { chat, requests, stages };
}

test("two automatic continuations then a manual one keep one Markdown answer and ID", async () => {
  const { chat, requests, stages } = fixture([
    stream("~~~js\nconst example", "length"), json("const example = ", "length"),
    stream("42;", "length"), json("\n~~~"),
  ]);
  await chat.send("Code");
  assert.equal(chat.error, undefined);
  assert.equal(chat.messages[1].metadata.cutoff, "limit");
  assert.equal(requests.length, 3);
  assert.ok(stages.has("Continuing response…"));
  const id = chat.continuable;
  await chat.resume(id);
  assert.equal(chat.error, undefined);
  assert.equal(chat.messages.length, 2);
  assert.equal(chat.messages[1].id, id);
  assert.equal(chat.messages[1].metadata.cutoff, undefined);
  assert.equal(textOf(chat.messages[1]), "~~~js\nconst example = 42;\n~~~");
  assert.equal(requests.length, 4);
  assert.ok(requests.slice(1).every(r => !r.tools));
});

test("only suspicious replies are checked, only INCOMPLETE resumes", async () => {
  for (const text of ["The result is because the", "在这里我们准备介绍一个", "~~~ts\nlet data", "List\n2.", "$$\nx", "See [link](htt", '{"x":', "|a|b|\n|---|---|\n|a|"]) assert.ok(suspicious(text), text);
  for (const text of ["Task done", "OK", "~~~\nx\n~~~", "1. Paris", "这是一个示例"]) assert.ok(!suspicious(text));
  for (const verdict of ["COMPLETE", "INCOMPLETE", "UNCERTAIN", "Continue!"]) {
    const { chat, requests, stages } = fixture([json("This is the"), json(verdict), json(" answer.")]);
    await chat.send("Q");
    assert.ok(stages.has("Checking response completeness…"));
    assert.equal(requests[1].tools, undefined);
    assert.equal(requests.length, verdict === "INCOMPLETE" ? 3 : 2);
    assert.equal(textOf(chat.messages[1]), verdict === "INCOMPLETE" ? "This is the answer." : "This is the");
    assert.equal(chat.messages[1].metadata.cutoff, ["COMPLETE","INCOMPLETE"].includes(verdict) ? undefined : "possible");
  }
});

test("repetition, filtered text and broken streams don't trigger automatic retries", async () => {
  const repeated = fixture([json("Start", "length"), json("Start", "length")]);
  await repeated.chat.send("Question");
  assert.equal(textOf(repeated.chat.messages[1]), "Start");
  assert.equal(repeated.requests.length, 2);
  const filtered = fixture([stream("Not available", "content_filter")]);
  await filtered.chat.send("Q");
  assert.equal(filtered.chat.continuable, undefined);
  assert.match(filtered.chat.error, /filtered/);
  const broken = fixture([{ status: 200, body: 'data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n' }]);
  await broken.chat.send("Q");
  assert.equal(broken.requests.length, 1);
  assert.equal(broken.chat.continuable, "reply-1");
});

test("context errors summarize whole exchanges before fallback, persist the boundary and preserve originals", async () => {
  const { chat, requests } = fixture([json("First answer"), overflow, json("Important detail."), json("Next")],
    { list: async () => [{}], close() {} });
  const long = "Earlier prompt ".repeat(120).trim();
  await chat.send(long);
  await chat.send("Latest");
  assert.equal(chat.error, undefined);
  assert.ok(!requests[2].tools && requests[3].tools);
  assert.match(JSON.stringify(requests[3]), /Important detail/);
  assert.doesNotMatch(JSON.stringify(requests[3]), /Earlier prompt/);
  assert.equal(textOf(chat.messages[0]), long);
  assert.ok(chat.messages.at(-1).metadata.summarized);
  const restored = fixture([json("Done")]);
  restored.chat.messages.push(...restoreMessages(JSON.parse(JSON.stringify(chat.messages))));
  await restored.chat.send("Again");
  assert.match(JSON.stringify(restored.requests[0]), /Important detail/);
  assert.equal(remainingBytes([ { role: "user", parts: [{ type: "text", text: "x".repeat(1000000) }] } ]), 960 * 1024);
});

test("streamed overflow after a write never replays it, even when the answer is cut off", async () => {
  let runs = 0;
  const { chat, requests } = fixture([
    json("", "tool_calls", [{ id: "edit", function: { name: "fixture__edit", arguments: "{}" } }]),
    { status: 200, body: 'data: {"error":{"message":"maximum context length exceeded"}}\n\n' },
    json("A compact file"), json("The change", "length"), json(" was applied."),
  ], { list: async () => [{}], execute: async () => { runs++; return [{ changedData: true, value: { applied: true }, summary: "Local label" }]; }, close() {} });
  const text = "File body ".repeat(500);
  await chat.send("Do it", { textFiles: [{ name: "test.txt", sizeBytes: text.length, text }] });
  assert.equal(chat.error, undefined);
  assert.equal(runs, 1);
  assert.equal(textOf(chat.messages[1]), "The change was applied.");
  assert.equal(requests[3].messages.at(-1).role, "tool");
  assert.equal(requests[4].tools, undefined);
  assert.doesNotMatch(JSON.stringify(requests[2]), /Local label|fixture__edit/);
  assert.equal(chat.messages[0].metadata.textFiles[0].text, text);
});

test("chunking splits rejected parts and asks before the ninth summary call", async () => {
  for (const allowed of [true, false]) {
    const { chat, requests } = fixture([overflow, overflow, ...Array(9).fill(json("small")), json("Done")]);
    let approvals = 0;
    chat.approveSummary = async () => { approvals++; assert.equal(requests.length, 9); return allowed; };
    const text = "测试".repeat(20000);
    await chat.send("Read", { textFiles: [{ name: "note", sizeBytes: 120000, text }] });
    assert.equal(approvals, 1);
    assert.equal(requests.length, allowed ? 12 : 9);
    assert.doesNotMatch(JSON.stringify(requests), /�/);
    if (allowed) assert.equal(textOf(chat.messages[1]), "Done");
    else assert.match(chat.error, /stopped/);
  }
});

test("Stop during verification leaves the original answer intact", async () => {
  const { chat, requests } = fixture([json("The result is"), () => {
    chat.stop();
    return json("INCOMPLETE");
  }]);
  await chat.send("What?");
  assert.equal(requests.length, 2);
  assert.equal(chat.error, undefined);
  assert.equal(textOf(chat.messages[1]), "The result is");
  assert.equal(chat.operation, undefined);
});
