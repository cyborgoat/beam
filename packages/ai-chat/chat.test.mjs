import assert from "node:assert/strict";
import test from "node:test";
import { createChat } from "@shadcn/helpers/ai-sdk";
import { Conversation, textOf } from "./src/chat.ts";

function fixtureTransport() {
  return createChat().transport({
    delayMs: 0,
    fallback({ writer, messages }) {
      const prompt = textOf(messages.at(-1));
      if (prompt === "Thanks") writer.text("You're welcome!");
      else if (messages.length > 1) writer.text("Follow-up reply");
      else writer.text("Example code\n\n```js\nconst value = 42;\n```\nCheck in");
    },
  });
}

test("streams Markdown into a single reply and accepts follow-ups", async () => {
  const updates = [];
  const chat = new Conversation(fixtureTransport(), () => {
    const last = chat.messages.at(-1);
    updates.push({ id: last.id, text: textOf(last), progress: chat.progress });
  });
  await chat.send("Show me some code");
  assert.equal(chat.messages.length, 2);
  assert.equal(new Set(updates.map(update => update.id)).size, 1);
  assert.ok(updates[0].text.length < updates.at(-1).text.length);
  assert.equal(updates[0].progress, "Writing response…");
  assert.equal(updates.at(-1).progress, undefined);
  assert.match(textOf(chat.messages[1]), /```js/);
  await chat.send("An arbitrary question");
  assert.match(textOf(chat.messages[3]), /Follow-up/);
  assert.equal(new Set(chat.messages.map(message => message.id)).size, 4);
  assert.equal(chat.busy, false);
});

test("stop keeps partial text, rejects overlapping sends and permits a new turn", async () => {
  const chat = new Conversation(fixtureTransport(), () => {
    if (chat.messages.length === 2) chat.stop();
  });
  const first = chat.send("Plan my day");
  await chat.send("ignored");
  await first;
  assert.equal(chat.progress, undefined);
  assert.equal(chat.messages.length, 2);
  const partial = textOf(chat.messages[1]);
  assert.ok(partial && !partial.includes("Check in"));
  await chat.send("Thanks");
  assert.equal(textOf(chat.messages[1]), partial);
  assert.equal(textOf(chat.messages[3]), "You're welcome!");
  assert.equal(chat.error, undefined);
});

test("a reset during startup leaves the new conversation untouched", async () => {
  let renders = 0;
  const start = () => new Conversation(fixtureTransport(), () => renders++);
  const previous = start();
  const pending = previous.send("Hello");
  previous.stop();
  const current = start();
  await pending;
  assert.equal(renders, 0);
  assert.deepEqual(current.messages, []);
});
