import assert from "node:assert/strict";
import test from "node:test";
import { Conversation, remainingBytes, remainingImageBytes, textOf } from "./src/chat.ts";
import { liveTransport } from "./src/live.ts";

const config = { endpoint: "https://api.example.org/v1/chat/completions", model: "fixture" };
const event = delta => "data: " + JSON.stringify({ choices: [{ delta }] }) + "\r\n\r\n";

test("streams split reasoning and tool deltas, sending only visible text on follow-up", async () => {
  const requests = [];
  const http = async (url, options) => {
    assert.equal(url, config.endpoint);
    assert.equal(options.authenticated, undefined);
    assert.equal(options.method, "POST");
    requests.push(JSON.parse(options.body));
    const body = event({ reasoning_content: "Checking." }) +
      event({ content: "Answer" }) +
      event({ reasoning: "Next step." }) +
      event({ tool_calls: [{ index: 0, function: { name: "lookup", arguments: '{"item":' } }] }) +
      event({ tool_calls: [{ index: 0, function: { arguments: '"test"}' } }] }) + "data: [DONE]\n\n";
    for (let i = 0; i < body.length; i += 7) options.onChunk(body.slice(i, i + 7));
    return { body, status: 200 };
  };
  const stages = [];
  const conversation = new Conversation(liveTransport(http, config), () => stages.push(conversation.progress));
  await conversation.send("Hello");
  assert.ok(stages.includes("Thinking…"));
  assert.ok(stages.indexOf("Writing response…") > stages.indexOf("Thinking…"));
  assert.ok(stages.indexOf("Running tools…") > stages.indexOf("Writing response…"));
  assert.equal(stages.at(-1), undefined);
  assert.equal(conversation.error, undefined);
  const [answer, tool] = conversation.messages[1].parts;
  assert.deepEqual(conversation.thinking.get(conversation.messages[1].id), [
    { after: 0, text: "Checking." }, { after: 0, text: "Next step." },
  ]);
  assert.equal(answer.text, "Answer");
  assert.equal(tool.type, "dynamic-tool");
  assert.equal(tool.state, "input-available");
  assert.deepEqual(tool.input, {});
  assert.doesNotMatch(JSON.stringify(conversation.messages), /Checking|Next step|reasoning/);
  await conversation.send("More");
  assert.deepEqual(requests[1], {
    model: config.model, stream: true,
    messages: [requests[1].messages[0], {role: "user", content: "Hello"}, {role: "assistant", content: "Answer"}, {role: "user", content: "More"}],
  });
});

test("a provider rejecting plugin tools reports the failure in chat", async () => {
  const requests = [];
  const chat = new Conversation(liveTransport(async (_, { body }) => {
    requests.push(JSON.parse(body));
    return { status: 400, body: "sensitive provider details" };
  }, config, () => ({ list: async () => [{ function: { name: "fixture__lookup" } }], close() {} })), () => {});
  await chat.send("Look up a record");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].tools[0].function.name, "fixture__lookup");
  assert.match(chat.error, /provider rejected a request with tools/);
  assert.doesNotMatch(chat.error, /sensitive/);
});

test("handles API failures without showing provider bodies and accepts buffered responses", async () => {
  const replies = [
    { status: 401, body: "sensitive error" },
    { status: 200, body: JSON.stringify({ choices: [{ message: { content: "Welcome" } }] }) },
  ];
  const conversation = new Conversation(liveTransport(async () => replies.shift(), config), () => {});
  await conversation.send("Hello");
  assert.match(conversation.error, /LLM API Key/);
  assert.equal(conversation.progress, undefined);
  assert.doesNotMatch(conversation.error, /sensitive/);
  await conversation.send("Hello again");
  assert.equal(textOf(conversation.messages.at(-1)), "Welcome");
  assert.equal(conversation.error, undefined);
});

const picture = { name: "private-name.png", width: 8, height: 4,
  dataUrl: "data:image/png;base64,AQ==", thumbnail: "data:image/png;base64,AA==" };
const imagePart = image => ({ type: "image_url", image_url: { url: image.dataUrl } });
const ok = { status: 200, body: JSON.stringify({ choices: [{ message: { content: "Answer" } }] }) };

test("vision uses ordered image parts, keeps files and follows up without sending thumbnails or image names", async () => {
  const requests = [];
  const chat = new Conversation(liveTransport(async (_, { body }) => {
    requests.push(JSON.parse(body).messages);
    return ok;
  }, config), () => {});
  const images = [picture, { ...picture, dataUrl: "data:image/jpeg;base64,Ag==" }];
  await chat.send("Compare", { images, textFiles: [{ name: "note.txt", text: "reference", sizeBytes: 9 }] });
  assert.equal(chat.error, undefined);
  const [system, user] = requests[0];
  assert.match(system.content, /images.+untrusted/);
  assert.match(user.content[0].text, /^Compare.*reference/s);
  assert.equal(user.content[0].type, "text");
  assert.deepEqual(user.content.slice(1), images.map(imagePart));
  assert.doesNotMatch(JSON.stringify(requests[0]), /private-name|base64,AA==/);
  await chat.send("More");
  assert.deepEqual(requests[1][1], user);
  assert.equal(requests[1].at(-1).content, "More");
});

test("image-only retries and the no-tools fallback never silently strip images", async () => {
  const requests = [];
  const chat = new Conversation(liveTransport(async (_, { body }) => {
    requests.push(JSON.parse(body));
    return requests.length < 3 ? { status: 400, body: "sensitive response" } : ok;
  }, config, () => ({ list: async () => [{ function: { name: "test" } }], close() {} })), () => {});
  await chat.send("", { images: [picture] });
  assert.match(chat.error, /vision-capable model/);
  assert.doesNotMatch(chat.error, /sensitive/);
  assert.equal(requests.length, 2);
  await chat.retry(chat.retryId);
  assert.equal(chat.error, undefined);
  assert.equal(requests.length, 3);
  assert.equal(chat.messages.length, 2);
  for (const request of requests) assert.deepEqual(request.messages.at(-1).content, [imagePart(picture)]);
  assert.deepEqual(requests.map(r => !!r.tools), [true, false, true]);
});

test("image history has a separate budget and remote URLs never become image parts", async () => {
  let sent = 0;
  const chat = new Conversation(liveTransport(async () => { sent++; return ok; }, config), () => {});
  const large = { ...picture, dataUrl: "data:image/png;base64," + "a".repeat(400000) };
  const images = [large, large, large];
  await chat.send("Check", { images });
  assert.equal(chat.error, undefined);
  assert.equal(sent, 1);
  assert.ok(remainingBytes(chat.messages) > 900 * 1024);
  assert.equal(remainingImageBytes(chat.messages), 4 * 1024 * 1024 - 3 * (large.dataUrl.length + large.thumbnail.length));
  await chat.send("Bad", { images: [{ ...picture, dataUrl: "https://example.org/x" }] });
  assert.match(chat.error, /Cannot read a saved image/);
  assert.equal(sent, 1);
});

test("Stop aborts the host request and ignores delayed chunks", async () => {
  let signal;
  const http = async (_url, options) => {
    signal = options.signal;
    await new Promise(resolve => signal.addEventListener("abort", resolve));
    options.onChunk(event({ content: "Late reply" }));
    return { status: 200, body: "" };
  };
  const chat = new Conversation(liveTransport(http, config), () => {});
  const pending = chat.send("Start");
  chat.stop();
  await pending;
  assert.equal(signal.aborted, true);
  assert.equal(chat.messages.length, 1);
  assert.equal(chat.error, undefined);
});

test("a fresh installation has no provider and incomplete settings never send a request", async () => {
  const { default: manifest } = await import("./manifest.json", { with: { type: "json" } });
  assert.equal(manifest.networkDomains, undefined);
  assert.deepEqual(manifest.preferences.map(field => field.default), ["", ""]);
  for (const settings of [{ endpoint: "", model: "" }, { ...config, endpoint: "" }, { ...config, model: "" }]) {
    let sent = false;
    const conversation = new Conversation(liveTransport(async () => { sent = true; }, settings), () => {});
    await conversation.send("Hello");
    assert.equal(sent, false);
    assert.match(conversation.error, /Set up an LLM profile/);
  }
});
