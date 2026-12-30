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
  const load = (overrides = {}, presentation, rerender = () => {}) => Sessions.load({
    presentation,
    preferences: { ...preferences, ...overrides }, capabilities: ["chatPanel"], storage, rerender,
  }, createChat().transport({ delayMs: 0, fallback: "Hello there" }));
  return { load, values, storage };
}

async function send(sessions, text, context) {
  sessions.send(text, context);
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

test("sent attachment snapshots survive quick chat handoff and restore within one profile", async () => {
  const { load, values } = fixture();
  const quick = await load({}, "inline");
  const context = { textFiles: [{ name: "idea.txt", sizeBytes: 5, text: "hello" }],
    images: [{ name: "plan.jpg", dataUrl: "data:image/jpeg;base64,AQ==", thumbnail: "data:image/png;base64,AA==", width: 25, height: 20 }] };
  await send(quick, "Read this", context);
  const panel = await load({}, "tab");
  await panel.openPanel(quick.transfer());
  assert.deepEqual(panel.current.messages[0].metadata, context);
  await panel.finish();
  const restored = await load();
  assert.deepEqual(restored.current.messages[0].metadata, context);
  assert.equal((await load({ model: "other" })).current.messages.length, 0);
  await restored.action("delete", restored.activeId, true);
  await restored.finish();
  assert.ok(![...values.values()].some(value => /idea.txt|data:image/.test(value)));
});

test("image-only prompts have a title and can be edited in a new chat", async () => {
  const { load } = fixture();
  const chat = await load();
  const images = [{ name: "Diagram.png", dataUrl: "data:image/png;base64,AQ==", thumbnail: "data:image/png;base64,AA==", width: 2, height: 5 }];
  await send(chat, "", { images });
  assert.equal(chat.view.items[0].title, "Diagram.png");
  await chat.action("chat.branch", chat.current.messages[0].id);
  assert.deepEqual(chat.current.branchDraft, { text: "", images });
});

test("quick chats transfer to a single panel without overwriting its open sessions", async () => {
  const { load } = fixture();
  const panel = await load({}, "tab");
  await send(panel, "Long conversation");
  const first = panel.activeId;
  const quick = await load({}, "inline");
  await send(quick, "Quick question");
  assert.equal(quick.view.activeId, quick.activeId);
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

test("inline chat keeps an unsent session accessible after starting another chat", async () => {
  const { load } = fixture();
  const chat = await load({}, "inline");
  const first = chat.activeId;
  await chat.action("new", first);
  assert.notEqual(chat.activeId, first);
  await chat.action("history");
  assert.ok(chat.view.items.some(item => item.id === first));
  await chat.action("select", first);
  assert.equal(chat.activeId, first);
});

test("inline chat reads only update activity, preserving window tabs and message timestamps", async () => {
  const { load, values } = fixture();
  const panel = await load({}, "tab");
  await send(panel, "Saved in the window");
  const saved = panel.activeId;
  const sidebar = await load({}, "inline");
  const blank = sidebar.activeId;
  assert.equal(sidebar.current.messages.length, 0);
  const quick = await load({}, "inline");
  await send(quick, "From the launcher");
  const other = await load({ model: "other" }, "inline");
  await send(other, "Other profile");
  const before = [...values];
  await sidebar.action("history");
  assert.deepEqual(new Set(sidebar.view.items.map(i => i.id)), new Set([saved, quick.activeId, blank]));
  await sidebar.action("select", saved);
  assert.equal(textOf(sidebar.current.messages[0]), "Saved in the window");
  await sidebar.action("select", quick.activeId);
  assert.equal(textOf(sidebar.current.messages[0]), "From the launcher");
  await sidebar.action("new");
  assert.equal(sidebar.activeId, blank);
  const withoutActivity = entries => entries.map(([key, value]) => [key,
    JSON.parse(value, (field, v) => field === "lastActiveAt" ? undefined : v)]);
  assert.deepEqual(withoutActivity([...values]), withoutActivity(before));
  await send(sidebar, "From this plugin");
  await sidebar.action("new");
  assert.notEqual(sidebar.activeId, blank);
  await sidebar.action("select", saved);
  await send(sidebar, "Continue this in the window");
  await panel.openPanel(sidebar.transfer());
  await sidebar.action("transferred");
  assert.notEqual(sidebar.activeId, saved);
  assert.equal(panel.activeId, saved);
  assert.equal(textOf(panel.current.messages[2]), "Continue this in the window");
  assert.equal(panel.view.items.filter(i => i.id === saved).length, 1);
  assert.ok(panel.view.items.some(i => i.id === blank));
});

test("pinning, reading and restoring preserve the last message timestamp", async () => {
  const { load, values } = fixture();
  const chat = await load({}, "inline");
  await send(chat, "Long lived");
  const id = chat.activeId;
  const key = chat.transfer().scope + ":quick:" + id;
  const item = () => JSON.parse(values.get(key)).item;
  const messageTime = item().updatedAt;
  await chat.action("pin", id);
  assert.equal(item().pinned, true);
  await chat.action("archive", id);
  assert.equal(item().archiveOrigin, "manual");
  assert.ok(item().archivedAt >= messageTime);
  await chat.action("restore", id);
  assert.equal(item().archivedAt, undefined);
  assert.equal(item().archiveOrigin, undefined);
  assert.ok(item().lastActiveAt >= messageTime);
  await chat.action("unpin", id);
  assert.equal(item().pinned, false);
  await chat.action("new");
  await chat.action("select", id);
  assert.equal(item().updatedAt, messageTime);
  assert.equal(chat.view.items.find(row => row.id === id).lastActiveAt, item().lastActiveAt);
});

test("batch changes cannot select a deleted background tab or affect another profile", async () => {
  const { load, values } = fixture();
  const chat = await load({}, "tab");
  await send(chat, "First");
  const first = chat.activeId;
  await chat.action("new");
  await send(chat, "Second");
  const second = chat.activeId;
  const key = chat.transfer().scope;
  values.set(key, JSON.stringify({ activeId: "", items: [] }));
  for (const id of [first, second]) values.delete(key + ":" + id);
  await chat.action("history.sync", "other", false, [first, second]);
  assert.equal(chat.activeId, second);
  await chat.action("history.sync", key, false, [first, second]);
  assert.equal(chat.view.items.length, 1);
  assert.equal(chat.current.messages.length, 0);
  assert.ok(![first, second].includes(chat.activeId));
});

test("sidebar edits survive import and confirmed deletion clears pending and saved copies", async () => {
  const { load, values } = fixture();
  const sidebar = await load({}, "inline");
  await send(sidebar, "Initial prompt");
  const id = sidebar.activeId;
  const title = session => session.view.items.find(item => item.id === id)?.title;
  for (const invalid of ["  ", "x".repeat(101), null]) {
    await sidebar.action("rename", id, true, invalid);
    assert.equal(title(sidebar), "Initial prompt");
  }
  await sidebar.action("rename", id, true, "  Trip planning  ");
  await sidebar.action("archive", id);
  assert.notEqual(sidebar.activeId, id);
  const panel = await load({}, "tab");
  await panel.openPanel();
  assert.equal(title(panel), "Trip planning");
  assert.equal(panel.view.items.find(item => item.id === id).state, "archived");
  await sidebar.action("restore", id);
  assert.equal(textOf(sidebar.current.messages[0]), "Initial prompt");
  await send(sidebar, "Follow-up in the sidebar");
  await sidebar.action("delete", id);
  assert.equal(title(sidebar), "Trip planning");
  await sidebar.action("delete", id, true);
  const reopened = await load({}, "tab");
  await reopened.openPanel();
  assert.equal(title(reopened), undefined);
  assert.ok(![...values.values()].some(value => value.includes("Initial prompt") || value.includes("Follow-up")));
});

test("history changes reach another live window without disturbing its other tab", { timeout: 3000 }, async t => {
  const { load } = fixture();
  const previous = globalThis.self;
  globalThis.self = globalThis;
  t.after(() => { if (previous === undefined) delete globalThis.self; else globalThis.self = previous; });
  let changed;
  const panel = await load({}, "tab", () => changed?.());
  t.after(() => panel.dispose());
  await send(panel, "History item");
  const id = panel.activeId;
  await panel.action("new");
  const other = panel.activeId;
  await send(panel, "Keep open");
  const sidebar = await load({}, "inline");
  t.after(() => sidebar.dispose());
  await sidebar.action("history");
  async function edit(action, label) {
    const rendered = new Promise(resolve => { changed = resolve; });
    await sidebar.action(action, id, true, label);
    await rendered;
    assert.equal(panel.activeId, other);
  }
  await edit("rename", "New title");
  assert.equal(panel.view.items.find(item => item.id === id).title, "New title");
  await edit("delete");
  assert.ok(!panel.view.items.some(item => item.id === id));
  assert.equal(textOf(panel.current.messages[0]), "Keep open");
});

test("editing branches only the preceding turns and restores the prompt and files", async () => {
  const sessions = await fixture().load();
  await send(sessions, "First");
  const context = { textFiles: [{ name: "x.txt", sizeBytes: 1, text: "x" }],
    mentions: [{ start: 0, end: 6, pluginId: "board" }] };
  await send(sessions, "@Board add", context);
  const original = sessions.activeId;
  await sessions.action("chat.branch", sessions.current.messages[2].id);
  assert.notEqual(sessions.activeId, original);
  assert.equal(sessions.current.messages.length, 2);
  assert.deepEqual(sessions.current.branchDraft, { text: "@Board add", ...context });
  await sessions.action("chat.draftReceived", sessions.activeId);
  await send(sessions, "New prompt");
  await sessions.action("select", original);
  assert.equal(textOf(sessions.current.messages[2]), "@Board add");
});

test("search belongs to a conversation across handoff and history, thinking only survives a live handoff", async () => {
  const { load, values } = fixture();
  const quick = await load({}, "inline");
  const active = sessions => sessions.view.items.find(item => item.id === sessions.activeId);
  assert.ok(!active(quick).webSearch);
  await quick.action("chat.search", quick.activeId, false, true);
  assert.equal(active(quick).webSearch, true);
  assert.equal(values.size, 0);
  await send(quick, "Look up a public source");
  const reply = quick.current.messages.at(-1).id;
  const stages = [{ after: 0, text: "transient provider text" }, { after: 1, text: "next step" }];
  quick.current.thinking.set(reply, stages);
  const panel = await load({}, "tab");
  await panel.openPanel(quick.transfer());
  assert.equal(active(panel).webSearch, true);
  assert.deepEqual(panel.current.thinking.get(reply), stages);
  await panel.finish();
  assert.equal(panel.current.thinking.size, 0);
  assert.doesNotMatch(JSON.stringify([...values]), /transient provider text/);
  const restored = await load();
  assert.equal(active(restored).webSearch, true);
  assert.equal(restored.current.thinking.size, 0);
  await restored.action("chat.search", restored.activeId, false, false);
  assert.equal(active(await load()).webSearch, false);
  await restored.action("new");
  assert.ok(!active(restored).webSearch);
});

test("the next send moves a restored two-prompt launcher chat, excluding generated link requests", async () => {
  const { load } = fixture();
  const quick = await load({}, "inline");
  await send(quick, "First");
  quick.send("Read the page", undefined, "https://example.com");
  while (quick.current.busy) await new Promise(resolve => setTimeout(resolve, 1));
  await quick.flush();
  assert.equal(quick.view.moveOnSend, false);
  await send(quick, "Second");
  assert.equal(quick.view.moveOnSend, true);
  const restored = await load({}, "inline");
  assert.equal(restored.current.messages.length, 0);
  await restored.action("history");
  await restored.action("select", quick.activeId);
  assert.equal(restored.view.moveOnSend, true);
  const panel = await load();
  await panel.openPanel(quick.transfer());
  assert.equal(panel.view.moveOnSend, false);
  assert.deepEqual(panel.current.messages.map(textOf), quick.current.messages.map(textOf));
});

test("only a successful data change moves the next prompt, including after reopening", async () => {
  const { load, values } = fixture();
  const quick = await load({}, "inline");
  await send(quick, "Schedule this");
  const reply = quick.current.messages.at(-1);
  const part = { type: "dynamic-tool", toolName: "test", toolCallId: "example", input: {},
    state: "output-available", output: { summary: "Read", applied: true } };
  reply.parts.push(part);
  assert.equal(quick.view.moveOnSend, false);
  reply.parts.push({ ...part, state: "output-error", errorText: "Declined" });
  assert.equal(quick.view.moveOnSend, false);
  part.output.changedData = true;
  assert.equal(quick.view.moveOnSend, true);
  const { scope, id } = quick.transfer();
  const key = scope + ":quick:" + id;
  values.set(key, JSON.stringify({ ...JSON.parse(values.get(key)), messages: quick.current.messages }));
  const restored = await load({}, "inline");
  await restored.action("history");
  await restored.action("select", id);
  assert.equal(restored.view.moveOnSend, true);
});

test("live saves discover launcher chats and refresh idle messages without stealing focus", async () => {
  const { load } = fixture();
  const panel = await load();
  await send(panel, "Keep this open");
  const original = panel.activeId;
  const quick = await load({}, "inline");
  await send(quick, "One");
  const { scope, id } = quick.transfer();
  await panel.action("history.sync", scope, false, [id]);
  assert.equal(panel.activeId, original);
  assert.equal(panel.view.items.find(row => row.id === id).state, "closed");
  await panel.action("select", id);
  assert.equal(textOf(panel.current.messages[0]), "One");
  await send(quick, "Two");
  await panel.action("history.sync", scope, false, [id]);
  assert.equal(textOf(panel.current.messages[2]), "Two");
  await panel.openPanel(quick.transfer());
  assert.equal(panel.view.items.filter(row => row.id === id).length, 1);
});
