import assert from "node:assert/strict";
import test from "node:test";
import { createChat } from "@shadcn/helpers/ai-sdk";
import { Sessions } from "./src/sessions.ts";
import { textOf } from "./src/chat.ts";

function fixture() {
  const values = new Map();
  const storage = {
    getJson: async key => JSON.parse(values.get(key) ?? "null"),
    set: async (key, value) => values.set(key, value),
    remove: async key => values.delete(key),
    list: async () => [...values.keys()],
  };
  const preferences = { "network.profileId": "local", endpoint: "http://localhost:1234/chat", model: "example" };
  const load = (overrides = {}, presentation) => Sessions.load({
    presentation,
    preferences: { ...preferences, ...overrides }, capabilities: ["chatSessions", "chatPanel"], storage, rerender() {},
  }, createChat().transport({ delayMs: 0, fallback: "Hello there" }));
  return { load, values, storage };
}

async function send(sessions, text) {
  sessions.send(text);
  while (sessions.current.busy) await new Promise(resolve => setTimeout(resolve, 1));
  await sessions.finish();
  assert.equal(sessions.saveError, undefined);
}

test("tabs survive reopening, close keeps history, archive is reversible and deletion requires confirmation", async () => {
  const { load, values } = fixture();
  let sessions = await load();
  await send(sessions, "First prompt");
  const first = sessions.activeId;
  await sessions.action("new");
  await send(sessions, "Second prompt");
  const second = sessions.activeId;
  sessions = await load();
  assert.equal(sessions.activeId, second);
  assert.equal(sessions.view.items.length, 2);
  await sessions.action("close", second);
  assert.equal(sessions.activeId, first);
  assert.equal(textOf(sessions.current.messages[1]), "Hello there");
  await sessions.action("select", second);
  assert.equal(textOf(sessions.current.messages[0]), "Second prompt");
  await sessions.action("archive", second);
  sessions = await load();
  assert.equal(sessions.view.items.find(item => item.id === second).state, "archived");
  await sessions.action("restore", second);
  assert.equal(sessions.activeId, second);
  await sessions.action("delete", second);
  assert.equal(sessions.view.items.length, 2);
  await sessions.action("delete", second, true);
  assert.equal((await load()).activeId, first);
  assert.equal(values.size, 2);
  assert.ok(![...values.values()].some(value => value.includes("Second prompt")));
});

test("one profile cannot resume a different profile, endpoint or model's messages", async () => {
  const { load } = fixture();
  const sessions = await load();
  await send(sessions, "Private prompt");
  for (const other of [{ "network.profileId": "remote" }, { endpoint: "https://example.org/chat" }, { model: "other" }]) {
    const fresh = await load(other);
    assert.deepEqual(fresh.current.messages, []);
    assert.equal(fresh.view.items[0].updatedAt, 0);
  }
  assert.equal((await load()).current.messages.length, 2);
});

test("quick chats transfer to a single panel without overwriting its open sessions", async () => {
  const { load } = fixture();
  const panel = await load({}, "tab");
  await send(panel, "Long conversation");
  const first = panel.activeId;
  const quick = await load({}, "inline");
  await send(quick, "Quick question");
  assert.equal(quick.view, undefined);
  assert.equal(quick.current.messages.length, 2);
  const snapshot = quick.transfer();
  await panel.openPanel(snapshot);
  assert.equal(panel.activeId, quick.activeId);
  assert.equal(textOf(panel.current.messages[0]), "Quick question");
  await panel.action("new");
  assert.equal(panel.current.messages.length, 0);
  await panel.action("select", first);
  assert.equal(textOf(panel.current.messages[0]), "Long conversation");
  const reopened = await load({}, "tab");
  assert.equal(reopened.view.items.length, 2);
  const other = await load({ model: "different" }, "tab");
  await assert.rejects(() => other.openPanel(snapshot), /connection changed/i);
});

test("opening the panel directly imports quick history without selecting it or replacing an active tab", async () => {
  const { load } = fixture();
  const quick = await load({}, "inline");
  await send(quick, "One-off question");
  const panel = await load({}, "tab");
  const active = panel.activeId;
  await panel.openPanel();
  assert.equal(panel.activeId, active);
  assert.equal(panel.view.items.find(item => item.id === quick.activeId).state, "closed");
  await panel.openPanel();
  assert.equal(panel.view.items.length, 2);
  const draft = await load({}, "inline");
  await panel.openPanel(draft.transfer());
  assert.equal(panel.activeId, draft.activeId);
});

test("transferring after a history import preserves the follow-up in the open tab and on disk", async () => {
  const { load } = fixture();
  const quick = await load({}, "inline");
  await send(quick, "First");
  const panel = await load({}, "tab");
  await panel.openPanel();
  await panel.action("select", quick.activeId);
  await send(quick, "Follow-up");
  await panel.openPanel(quick.transfer());
  for (const session of [panel, await load({}, "tab")]) {
    assert.equal(session.current.messages.length, 4);
    assert.equal(textOf(session.current.messages[2]), "Follow-up");
  }
});

test("failed transfer preserves the source and deleting it after recovery is permanent", async () => {
  const { load, values, storage } = fixture();
  const quick = await load({}, "inline");
  await send(quick, "Temporary");
  const panel = await load({}, "tab");
  const snapshot = quick.transfer();
  const set = storage.set;
  storage.set = async (key, value) => {
    if (key === snapshot.scope) throw Error("Storage full");
    return set(key, value);
  };
  await assert.rejects(panel.openPanel(snapshot), /save changes/);
  assert.ok(values.has(snapshot.scope + ":quick:" + quick.activeId));
  storage.set = set;
  await panel.action("delete", quick.activeId, true);
  assert.equal(panel.saveError, undefined);
  const reopened = await load({}, "tab");
  await reopened.openPanel();
  assert.ok(!reopened.view.items.some(item => item.id === quick.activeId));
  assert.ok(![...values.values()].some(value => value.includes("Temporary")));
});
