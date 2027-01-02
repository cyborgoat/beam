import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { resolve } from "node:path";
import { oneShotArgument } from "../src/launcherActivation.ts";
import { loading, sessionError, sessionRender } from "../src/plugins/sessionState.ts";

async function fixture(t, plugins = []) {
  const server = await createServer({
    configFile: false, plugins,
    resolve: { alias: { "@beam/plugin-sdk": resolve("packages/plugin-sdk/src/index.ts") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  return server;
}

const ready = { type: "ready", protocolVersion: 1, acknowledgesEvents: true };

function mockWorkers() {
  const workers = [];
  globalThis.window = globalThis;
  globalThis.Worker = class {
    messages = [];
    stopped = 0;
    constructor() { workers.push(this); }
    postMessage(message) { this.messages.push(message); }
    get last() { return this.messages.at(-1); }
    rpc(id, method, params) { this.send({ type: "rpc", id, method, params }); }
    get events() { return this.messages.filter(m => m.type === "event").map(m => m.event); }
    send(data) { this.onmessage({ data }); }
    terminate() { this.stopped++; }
  };
  return workers;
}

async function sessionFixture(t, { argument = null, settings = false, ...callbacks } = {}) {
  const server = await fixture(t);
  const { PluginSession } = await server.ssrLoadModule("/src/plugins/runtime.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const bundle = { permissions: ["storage"], code: "", revision: 1, preferences: {} };
  commands.pluginLoadBundle = async () => ({ ...bundle });
  const workers = mockWorkers();
  const session = new PluginSession("fixture", "demo", argument, {
    onLoading() {}, onLoaded() {}, onRender() {}, onError: assert.fail, onToast: assert.fail, ...callbacks,
  }, undefined, undefined, settings);
  t.after(async () => {
    session.terminate();
    await nextTurn();
    delete globalThis.Worker;
    delete globalThis.window;
  });
  async function reload(mount = true) {
    await session.refresh(true);
    const worker = workers.at(-1);
    if (mount) worker.send(ready);
    return worker;
  }
  return { server, commands, bundle, workers, session, reload };
}

function edit(value, key = "draft:example") {
  return { type: "render", view: { kind: "detail", title: "Edit", body: "Example", metadata: [], recovery: { key, value } } };
}

test("session replies preserve pending transfers and reset failed workers without dropping stopped edits", () => {
  const list = { kind: "list" }, form = { kind: "form", tab: { openInWindow: true } };
  const ready = sessionRender(loading(1, { presentation: {} }), list, 3);
  const transfer = sessionRender(ready, form, 4, true);
  assert.equal(transfer.view, list);
  assert.equal(transfer.windowView, form);
  const failed = sessionError(transfer, "invalid", 5);
  assert.equal(failed.acknowledgedEvent, 5);
  const recovered = sessionRender(failed, list);
  assert.deepEqual(recovered, { ...ready, acknowledgedEvent: 5 });
  const stopped = sessionError(sessionRender(ready, form), "stopped", undefined, true, true);
  assert.ok(stopped.stopped && stopped.view === form);
  assert.deepEqual(sessionError(transfer, "failed", undefined, true), { ...loading(2, ready.bundle), error: "failed" });
});

test("recovery follows checkpoints and explicit discard without restaging", async t => {
  const { commands, session, reload } = await sessionFixture(t, {
    onToast: message => assert.match(message, /recovery copy/),
  });
  const calls = [];
  const render = edit("draft text");
  commands.pluginDraft = async (id, revision, key, value, release) => calls.push([key, value, release]);
  commands.pluginStorageRemove = async (id, revision, key) => calls.push(key);
  const worker = await reload();
  worker.postMessage = message => {
    if (message.type === "checkpoint") worker.send({ type: "checkpoint", id: message.id });
    if (message.type === "event") calls.push(message.event.type);
    if (message.event?.type === "draft_discard") worker.send({ ...render, eventId: message.eventId });
  };
  worker.send(render);
  worker.send(render);
  const replies = [];
  const submitName = () => session.dispatch({ type: "sidebar_action", actionId: "name", value: "A/B" },
    error => replies.push(error));
  const rejected = submitName();
  worker.send(render);
  assert.deepEqual(replies, []);
  worker.send({ type: "error", eventId: rejected, message: "Invalid separator" });
  worker.send({ ...render, eventId: submitName() });
  assert.deepEqual(replies, ["Invalid separator", undefined]);
  await session.checkpoint();
  await session.discardRecovery();
  worker.send(render);
  assert.deepEqual(calls, ["sidebar_action", "sidebar_action", ["draft:example", "draft text", false],
    ["draft:example", null, false], "draft:example", "draft_discard"]);

  const tab = {title: "Example", workspace: "one", dirty: true, resumeArgument: render.view.recovery.key};
  worker.send({ type: "render", view: { ...edit("new text").view, tab } });
  await session.checkpoint();
  const save = commands.pluginDraft;
  commands.pluginDraft = async () => { throw Error("disk full"); };
  await assert.rejects(session.prepareWorkspaceSwitch(), /disk full/);
  assert.equal(session.currentView.tab, tab);
  commands.pluginDraft = save;
  assert.equal(await session.prepareWorkspaceSwitch(), tab);
});

test("a queued discard cannot cross worker replacements, even at the same revision", async t => {
  const { commands, bundle, session, reload } = await sessionFixture(t);
  commands.pluginStorageRemove = assert.fail;
  for (const revision of [1, 2]) {
    commands.pluginDraft = () => nextTurn();
    const worker = await reload();
    worker.send(edit("first"));
    const discarded = assert.rejects(session.discardRecovery(), /interrupted/);
    bundle.revision = revision;
    await Promise.all([discarded, reload()]);
    assert.deepEqual(worker.events, []);
  }
});

test("a newer edit survives an in-flight discard", async t => {
  const { commands, session, reload } = await sessionFixture(t);
  const worker = await reload();
  const writes = [];
  commands.pluginDraft = async (_, revision, key, value) => writes.push([key, value]);
  worker.postMessage = m => worker.send({ type: "checkpoint", id: m.id });
  for (const key of ["draft:example", "draft:other"]) {
    worker.send(edit("first"));
    commands.pluginStorageRemove = async () => {
      worker.send(edit("second", key));
      await nextTurn();
      assert.equal(writes.at(-1)[1], "first");
    };
    await assert.rejects(session.discardRecovery(false), /interrupted/);
    await session.checkpoint();
    assert.deepEqual(writes.slice(-2), [[key, "second"], [key, null]]);
  }
});

test("checkpoints require the requested action and protect the transferred edit", async t => {
  const { commands, session, reload } = await sessionFixture(t);
  commands.pluginDraft = async () => null;
  const worker = await reload();
  worker.send(edit("first"));
  for (const failure of ["disk full", undefined]) {
    const save = session.checkpoint({ type: "tab_save" });
    const [event, checkpoint] = worker.messages.slice(-2);
    if (failure) worker.send({ type: "error", message: failure, eventId: event.eventId });
    worker.send(checkpoint);
    await assert.rejects(save, failure ? /disk full/ : /interrupted/);
  }
  const transfer = session.checkpoint("transfer");
  worker.send({ ...worker.last, snapshot: "first" });
  const { check } = await transfer;
  check();
  worker.send(edit("second"));
  assert.throws(check, /interrupted/);

  const tab = { documentId: "doc", title: "Document", dirty: false };
  worker.send({ type: "render", view: { kind: "list", sections: [], tab } });
  const closing = session.checkpoint();
  worker.send(worker.last);
  const clean = await closing;
  worker.send({ type: "render", view: { kind: "list", sections: [], tab: { ...tab, dirty: true } } });
  assert.throws(clean.check, /interrupted/);
});

test("repeated tab renders acknowledge a transfer once and keep it pending until presentation", async t => {
  const { server, commands, session, bundle } = await sessionFixture(t);
  globalThis.window = { addEventListener() {}, matchMedia: () => ({}), __TAURI_INTERNALS__: { metadata: { currentWindow: {}, currentWebview: {} } } };
  const { default: Editor } = await server.ssrLoadModule("/src/plugins/EditorWindow.tsx");
  const editor = new Editor({});
  editor.forceUpdate = () => {};
  editor.setState = update => Object.assign(editor.state, typeof update === "function" ? update(editor.state) : update);
  const tab = { title: "Test", documentId: "one", dirty: false };
  commands.takePluginTab = async () => ({ token: 0, revision: 1, pluginId: "fixture", commandId: "demo", payload: JSON.stringify({ tab }) });
  commands.finishPluginTab = t.mock.fn(() => nextTurn());
  await editor.receive();
  const page = editor.state.active;
  for (let i = 0; i < 2; i++) page.onReady(session, { tab }, bundle);
  assert.equal(page.pending.token, 0);
  await nextTurn();
  assert.equal(page.pending, undefined);
  assert.equal(commands.finishPluginTab.mock.callCount(), 1);
  commands.finishPluginTab = t.mock.fn(async () => { throw Error("expired"); });
  await editor.receive();
  assert.equal(commands.finishPluginTab.mock.callCount(), 1);
  assert.equal(editor.state.active, page);
  assert.equal(page.pending, undefined);
});

test("a late folder reply cannot clear the new worker's active dialog", async t => {
  const { session, bundle, commands, reload } = await sessionFixture(t, { settings: true });
  bundle.permissions = ["workspace:read"];
  commands.workspaceFolder = () => nextTurn();
  (await reload()).rpc(1, "workspace.choose");
  commands.workspaceFolder = () => new Promise(() => {});
  const worker = await reload();
  worker.send({ type: "render", view: { kind: "list", sections: [] } });
  worker.rpc(1, "workspace.choose");
  await nextTurn();
  assert.equal(worker.last.type, "mount");
  worker.postMessage = message => worker.send({ ...message, error: "unexpected checkpoint" });
  await session.prepareWorkspaceSwitch();
});

test("worker startup, dialog deadlines and session isolation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const errors = [], renders = [];
  const initialPrompt = oneShotArgument("What’s due tomorrow?");
  const { server, commands, bundle, workers, session, reload } = await sessionFixture(t, {
    argument: initialPrompt,
    onError: message => errors.push(message), onRender: view => renders.push(view),
  });
  let hides = 0;
  bundle.permissions = ["files:pick", "open_url"];
  let finish;
  commands.pluginPickFiles = () => new Promise(resolve => { finish = resolve; });
  const render = { type: "render", view: { kind: "list", sections: [] } };
  const incompatible = await reload(false);
  incompatible.send({ type: "ready" });
  assert.ok(incompatible.stopped);
  assert.match(errors.pop(), /protocol/);
  const stalled = await reload(false);
  t.mock.timers.tick(10_000);
  assert.ok(stalled.stopped);
  assert.match(errors.pop(), /ready/);
  const slow = await reload();
  // The stalled worker never mounted, so the first ready worker gets the prompt.
  assert.equal(slow.messages[0].argument, "What’s due tomorrow?");
  t.mock.timers.tick(35_000);
  assert.match(errors.pop(), /initializing/);
  const worker = await reload();
  assert.equal(worker.messages[0].type, "mount");
  assert.equal(worker.messages[0].argument, null);
  assert.equal(initialPrompt(), null);
  worker.rpc(1, "workspace.choose");
  assert.match(worker.last.error, /permission/);
  worker.rpc(2, "files.pick");
  t.mock.timers.tick(60_000);
  assert.ok(!worker.stopped);
  finish([]);
  await Promise.resolve();
  assert.equal(worker.last.ok, true);
  const sidebar = { id: "nav", title: "Browse", sections: [] };
  worker.send({ type: "render", view: { ...render.view, sidebar } });
  assert.equal(session.sidebar, sidebar);
  worker.send({ type: "render", view: { ...render.view }, reuseSidebar: true });
  assert.equal(renders.at(-1).sidebar, sidebar);
  worker.send(render);
  assert.equal(session.sidebar, undefined);
  t.mock.timers.tick(310_000);
  assert.equal(errors.length, 0);
  // Native focus loss owns visibility. Opening a link must never end the worker.
  commands.hideWindow = async () => { hides++; };
  commands.pluginOpenUrl = async () => { throw Error("Cannot open"); };
  await assert.rejects(session.openLink("https://example.org/"), /Cannot open/);
  assert.equal(hides, 0);
  commands.pluginOpenUrl = async () => {};
  await session.openLink("https://example.org/");
  assert.equal(hides, 0);
  assert.ok(!worker.stopped);
  commands.pluginOpenUrl = () => nextTurn();
  const oldOpen = session.openLink("https://example.org/");
  const late = worker.onmessage;
  const checkpoint = session.checkpoint();
  const stalledAction = await reload();
  await assert.rejects(checkpoint, /interrupted/);
  await oldOpen;
  assert.equal(hides, 0);
  stalledAction.send(render);
  session.dispatch({ type: "search_change", value: "one" });
  t.mock.timers.tick(30_000);
  session.dispatch({ type: "search_change", value: "two" });
  stalledAction.send(render); // An unrelated render does not acknowledge the event.
  t.mock.timers.tick(5_000);
  assert.ok(stalledAction.stopped);
  assert.match(errors.pop(), /stopped responding/);
  const picker = await reload();
  // A tool can commit after mount starts, while the initial snapshot is in flight.
  const change = { type: "agent_data_change", documents: { moved: "new", removed: null } };
  const refreshId = session.dispatch(change);
  assert.deepEqual(picker.last.event, change);
  picker.send(render);
  picker.send({ ...render, eventId: refreshId });
  const pick = session.dispatch({ type: "action", actionId: "pick" });
  picker.rpc(12, "files.pick");
  t.mock.timers.tick(60_000);
  assert.ok(!picker.stopped);
  finish([]);
  await Promise.resolve();
  picker.send({ ...render, eventId: pick });
  t.mock.timers.tick(305_000);
  assert.ok(!picker.stopped);
  const before = renders.length;
  const fresh = await reload();
  assert.equal(worker.onmessage, null);
  late({ data: render });
  assert.equal(renders.length, before);
  fresh.send(render);
  const skipped = new Promise(resolve => session.dispatch({ type: "search_change", value: "a" }, resolve));
  session.dispatch({ type: "search_change", value: "ab" });
  fresh.send({ ...render, eventId: 2 });
  fresh.send({ ...render, eventId: 1 });
  assert.equal(renders.length, before + 2);
  assert.match(await skipped, /interrupted/);
  t.mock.timers.tick(35_000);
  assert.ok(!fresh.stopped);
  // Only the current worker can receive chunks. Cancellation is tied to the host request.
  fresh.rpc(7, "http.request", { requestId: "7", request: "{}" });
  assert.match(fresh.last.error, /permission/);
  fresh.onerror({ message: "crash" });
  assert.ok(fresh.stopped);
  assert.equal(errors.pop(), "crash");
  globalThis.__TAURI_INTERNALS__ = { transformCallback: () => 1 };
  t.after(() => { delete globalThis.__TAURI_INTERNALS__; });
  Object.assign(bundle, { permissions: ["network", "files:pick"], revision: 2 });
  const online = await reload();
  online.send(render);
  let cancelId, activeId, pendingChannel;
  commands.pluginCancelHttp = async (_plugin, _revision, id) => { cancelId = id; };
  commands.pluginHttp = async (_plugin, _revision, id, _request, channel) => {
    activeId = id;
    pendingChannel = channel;
    channel.onmessage("Hi");
    return new Promise(() => {});
  };
  online.rpc(8, "http.request", { requestId: "8", request: '{"stream":true}' });
  assert.deepEqual(online.last, { type: "http_chunk", requestId: "8", text: "Hi" });
  const hung = await reload(false);
  assert.ok(activeId);
  assert.equal(cancelId, activeId);
  pendingChannel.onmessage("late");
  assert.equal(online.last.text, "Hi");
  assert.equal(hung.messages.length, 0);
  hung.send(ready);
  hung.rpc(3, "files.pick");
  t.mock.timers.tick(305_000);
  assert.ok(hung.stopped);

  const { connection, toolCallKey } = await server.ssrLoadModule("/src/ai/mcp.ts");
  const key = toolCallKey("edit", { title: "A", tags: ["one", "two"] });
  assert.equal(key, toolCallKey("edit", { tags: ["one", "two"], title: "A" }));
  assert.notEqual(key, toolCallKey("edit", { title: "A", tags: ["two", "one"] }));

  // Answer discovery, then leave the first tool call hanging.
  globalThis.Worker.prototype.postMessage = (_, [port]) => {
    port.onmessage = ({ data }) => {
      if (data.method === "tools/call") return;
      const result = { resultType: "complete", tools: [], capabilities: { tools: {} },
        supportedVersions: [data.params._meta["io.modelcontextprotocol/protocolVersion"]] };
      port.postMessage({ jsonrpc: "2.0", id: data.id, result });
    };
  };
  const tools = await connection({ id: "fixture", revision: 2, commands: [{ id: "demo" }] },
    { signal: new AbortController().signal });
  const call = () => tools.call({ name: "edit", inputSchema: { properties: {} } }, {}, new Map());
  const timeout = call();
  t.mock.timers.tick(15_000);
  await assert.rejects(timeout, /timed out/);
  await assert.rejects(call(), /unavailable/);
  const controller = new AbortController();
  const other = await connection({ id: "fixture", revision: 2, commands: [{ id: "demo" }] },
    { signal: controller.signal, profile: "" });
  const pending = other.call({ name: "edit", inputSchema: { properties: {} } }, {}, new Map());
  controller.abort();
  await assert.rejects(pending, /interrupted/);
  assert.ok(workers.at(-1).stopped);
});

test("a detached worker restores the last queued edit and preserves independent tab state", async t => {
  const server = await fixture(t);
  const { definePlugin } = await server.ssrLoadModule("/packages/plugin-sdk/src/runtime.ts");
  const messages = [];
  globalThis.postMessage = message => messages.push(message);
  t.after(() => { delete globalThis.postMessage; delete globalThis.onmessage; });
  const start = (presentation, snapshot) => {
    definePlugin({ commands: { demo: {
      init: () => ({ text: "" }),
      render: (s, ctx) => ({ kind: "detail", title: ctx.presentation, metadata: [], body: s.text }),
      onEvent: async (e, s) => { await Promise.resolve(); s.text = e.value; },
      exportState: s => s,
      restoreState: value => value,
    } } });
    const handler = globalThis.onmessage;
    const send = data => handler({ data });
    send({ type: "mount", commandId: "demo", presentation, snapshot });
    return send;
  };
  const first = start("inline");
  first({ type: "event", event: { type: "form_change", fieldId: "text", value: "latest" }, eventId: 1 });
  first({ type: "checkpoint", id: 7, exportState: true });
  await nextTurn();
  const transfer = messages.at(-1);
  assert.equal(transfer.id, 7);
  assert.deepEqual(JSON.parse(transfer.snapshot), { text: "latest" });
  const tab = start("tab", transfer.snapshot);
  await nextTurn();
  assert.equal(messages.at(-1).view.title, "tab");
  assert.equal(messages.at(-1).view.body, "latest");
  start("tab");
  await nextTurn();
  assert.equal(messages.at(-1).view.body, "");
  tab({ type: "checkpoint", id: 8, exportState: true });
  await nextTurn();
  assert.equal(messages.at(-1).snapshot, transfer.snapshot);
});

function brokerClient(t, broker, side, report) {
  const { port1, port2 } = new MessageChannel();
  broker.attach(port1, side, report);
  t.after(() => port2.close());
  return payload => new Promise((resolve, reject) => {
    port2.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.value);
    port2.postMessage(payload);
  });
}

test("scope questions shortlist ranked sources without limiting explicit requests", async t => {
  const server = await fixture(t);
  const { Broker } = await server.ssrLoadModule("/src/ai/broker.ts");
  const { ScopePrompt } = await server.ssrLoadModule("/src/ai/ScopePrompt.tsx");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const providers = ["alpha", "beta", "gamma", "delta", "epsilon", "disabled"].map(id => ({
    id, name: id, selected: id !== "disabled", tools: false, commands: [],
  }));
  commands.agentRequest = async () => JSON.stringify({ enabled: true, profile: "fixture", providers });
  const broker = new Broker();
  t.after(() => broker.dispose());
  async function select(sources, mentions = [], intent = "clarify") {
    let question;
    const request = brokerClient(t, broker, undefined, run => {
      if (!run?.question) return;
      question = run.question;
      question.answer(question.draft);
    });
    const directory = await request({ type: "list", mentions });
    assert.equal(directory.sources.length, 5);
    const result = await request({ type: "select", selection: { sources, intent } });
    return { question, selected: result.selected };
  }
  const ranked = ["delta", "gamma", "alpha", "beta"];
  const { question, selected } = await select(ranked);
  assert.deepEqual(selected, ranked.slice(0, 3));
  assert.deepEqual(question.options.map(s => s.id), selected);
  assert.deepEqual(question.more.map(s => s.id), ["beta", "epsilon"]);
  const render = () => renderToStaticMarkup(createElement(ScopePrompt, { question }));
  assert.match(render(), /delta.*gamma.*alpha.*More sources/);
  assert.doesNotMatch(render(), /beta|epsilon|>disabled</);
  // Returning to a collapsed question keeps manually added sources visible.
  question.draft.sources.push("epsilon");
  assert.match(render(), /epsilon/);
  assert.doesNotMatch(render(), /beta/);

  assert.deepEqual((await select([])).selected, []);
  assert.deepEqual((await select(["gamma"])).selected, ["gamma"]);
  assert.deepEqual((await select(ranked, ["epsilon", "delta"])).selected, ["epsilon", "delta", "gamma"]);
  assert.deepEqual((await select([], ranked)).selected, ranked);
  assert.deepEqual(await select(ranked, [], "explicit"), { question: undefined, selected: ranked });
});

test("side chat discovers third-party tools and only narrows global access", async t => {
  const server = await fixture(t);
  const { Broker, mentionCatalog, mentionPage } = await server.ssrLoadModule("/src/ai/broker.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const providers = ["board", "mail", "muted", "disabled", "manual"].map(id => ({
    id, name: id.toUpperCase(), revision: 1, tools: id !== "manual", selected: id !== "disabled",
    commands: [{ id: "show", title: "Show" }],
  }));
  let enabled = true;
  commands.agentRequest = async () => JSON.stringify({ enabled, profile: "fixture", providers });
  const loaded = [];
  commands.pluginLoadBundle = async id => {
    loaded.push(id);
    return { code: "", revision: 1 };
  };
  globalThis.window = globalThis;
  globalThis.Worker = class {
    postMessage(_, [port]) {
      this.port = port;
      port.onmessage = ({ data: { id, params } }) => port.postMessage({ jsonrpc: "2.0", id, result: {
        resultType: "complete", capabilities: { tools: {}, mentionItems: true },
        items: Array.from({ length: 11 }, (_, i) => ({ id: String(i), title: "Card " + i })),
        supportedVersions: [params._meta["io.modelcontextprotocol/protocolVersion"]],
        structuredContent: { data: { matches: [] } },
        tools: [{ name: "find", description: "Search", inputSchema: { type: "object", properties: {}, required: [] },
          _meta: { "beam.x21labs.com/access": "search" } }],
      } });
    }
    terminate() { this.port.close(); }
  };
  const broker = new Broker();
  t.after(() => { broker.dispose(); delete globalThis.Worker; delete globalThis.window; });
  const side = { pluginId: "board", view: "table", excluded: new Set(["muted"]) };
  async function list() {
    const runs = [];
    const request = brokerClient(t, broker, side, run => runs.push(run));
    const result = await request({ type: "list", mentions: ["board", "mail"] });
    assert.deepEqual(runs, []);
    if (enabled) {
      const calls = ["board__find", "mail__find"].map(name => ({ id: name, name, args: "{}" }));
      const replies = await request({ type: "execute", calls });
      assert.deepEqual(replies.map(reply => reply.value), [{ matches: [] }, { matches: [] }]);
      assert.equal(runs.length, 2);
      assert.equal(runs[0].count, 2);
      assert.ok(Number.isFinite(runs[0].startedAt));
      assert.equal(runs[1], undefined);
      const [clock] = await request({ type: "execute", calls: [{ id: "clock", name: "get_current_time", args: "{}" }] });
      assert.match(clock.value.time, /^\d{2}:\d{2}:\d{2}$/);
      assert.equal(clock.value.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
    }
    return result;
  }
  // Ordinary messages use directory metadata and start no plugin workers.
  const questions = [];
  const request = brokerClient(t, broker, side, run => {
    if (!run?.question) return;
    questions.push(run.question.text);
    assert.ok(run.pausedAt !== undefined);
    run.question.answer({ sources: ["mail"], detail: "This week" });
  });
  const directory = await request({ type: "list" });
  assert.deepEqual(directory.sources.map(s => s.id), ["board", "mail"]);
  assert.deepEqual(loaded, []);
  const load = (sources, intent) => request({ type: "select", selection: { sources, intent } });
  await load(["board"], "focused");
  assert.deepEqual(loaded, ["board"]);
  assert.deepEqual(questions, []);
  const confirmed = await load(["mail"], "focused");
  assert.deepEqual(questions, ["Which sources should I check?"]);
  assert.equal(confirmed.detail, "This week");
  assert.equal(confirmed.confirmed, true);
  assert.deepEqual(confirmed.selected, ["mail"]);
  const calls = ["board__find", "mail__find"].map(name => ({ name, args: "{}" }));
  const denied = await request({ type: "execute", calls });
  assert.ok(denied.every(r => r.error));
  assert.deepEqual((await request({ type: "execute", calls: calls.slice(1) }))[0].value, { matches: [] });
  loaded.length = 0;
  const catalog = await list();
  assert.deepEqual(loaded, ["board", "mail"]);
  assert.deepEqual(catalog.activePlugin, { id: "board", name: "BOARD", view: "table" });
  assert.deepEqual(catalog.definitions.map(d => d.function.name), ["get_current_time", "board__find", "mail__find", "suggest_open"]);
  assert.doesNotMatch(JSON.stringify(catalog.definitions), /(board|manual|muted|disabled)\/show/);
  loaded.length = 0;
  const signal = new AbortController().signal;
  const suggestions = () => mentionCatalog(signal, { ...side, pluginId: "mail" });
  assert.deepEqual((await suggestions()).map(o => [o.pluginId, o.title]),
    [["mail", "MAIL"], ["board", "BOARD"]]);
  assert.deepEqual(loaded, []);
  assert.deepEqual((await mentionCatalog(signal, side, ["mail"])).map(o => o.title), ["Find"]);
  const browse = (pluginId, context, cursor) => mentionPage(signal, context, pluginId, { view: "items", query: "", limit: 7, cursor });
  const first = await browse("mail", side);
  assert.equal(first.rows.length, 7);
  assert.equal((await browse("mail", undefined, first.nextCursor)).rows.length, 4);
  for (const blocked of ["muted", "disabled", "manual"]) assert.equal((await browse(blocked, side)).rows.length, 0);
  assert.deepEqual(loaded, ["mail", "mail", "mail"]);
  enabled = false;
  assert.deepEqual(await suggestions(), []);
  assert.deepEqual(await list(), []);
});

test("native events and commit replies refresh a mounted worker once per write, even during mount", async t => {
  const { server, bundle, workers, session, reload } = await sessionFixture(t);
  const { publishChange } = await server.ssrLoadModule("/src/ai/dataChanges.ts");
  let notify;
  globalThis.window = {
    setTimeout, clearTimeout,
    __TAURI_INTERNALS__: {
      transformCallback: fn => { notify = fn; return 1; },
      invoke: async cmd => { if (cmd === "plugin:event|listen") assert.equal(workers.length, 0); return 1; },
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  };
  Object.assign(bundle, { tools: true, revision: 9 });
  const worker = await reload();
  const first = { pluginId: "fixture", revision: 9, changeId: "first", affectedIds: ["a"],
    documents: { a: "b" }, changeType: "update" };
  const second = { ...first, changeId: "second", documents: { b: "c" } };
  notify({ payload: first });
  publishChange(first);
  publishChange(second);
  notify({ payload: second });
  publishChange({ ...first, changeId: "old", revision: 8 });
  publishChange({ ...first, changeId: "other", pluginId: "other" });
  assert.equal(worker.events.length, 2);
  assert.deepEqual(worker.events[1], { type: "agent_data_change", affectedIds: ["a"],
    documents: { a: "c", b: "c" }, changeType: "update" });
  session.terminate();
  publishChange({ ...first, changeId: "late" });
  assert.equal(worker.events.length, 2);
});

test("skipping a deletion rechecks dependent previews and prompts only for a changed one", async t => {
  const server = await fixture(t, [{
    name: "fixture-approvals",
    load(id) {
      if (id.endsWith("/src/ai/Review.tsx")) return "export const ask = window.review";
      if (id.endsWith("/src/ai/mcp.ts")) return "export const connection = window.connect, toolCallKey = (_, args) => args.id";
    },
  }]);
  let saved = "abcd";
  const reviews = [], notifications = [], tickets = new Map();
  const provider = { id: "board", revision: 1, selected: true, tools: true, name: "Board", commands: [] };
  globalThis.window = {
    review: async review => { reviews.push(review); return reviews.length === 1 ? [1, 2, 3] : []; },
    connect: async () => ({
      tools: [{ name: "remove", description: "Remove", inputSchema: { properties: {} },
        _meta: { "beam.x21labs.com/access": "destructive" } }],
      async call(_, { id }, overlay) {
        const before = overlay.get("board:items") ?? saved;
        return { _meta: { "beam.x21labs.com/change": { label: id, detail: "Remove " + id,
          review: { action: "Remove", title: id, warnings: id === "a" ? "invalid" :
            id === "c" && !overlay.size ? ["Also removes a link"] : [] },
          effect: { kind: "storage", key: "items", changeType: "delete", affectedIds: [id],
            before, after: before.replace(id, "") } } } };
      },
    }),
    __TAURI_INTERNALS__: { invoke: async () => 1, transformCallback: () => 1 },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  };
  const { Broker } = await server.ssrLoadModule("/src/ai/broker.ts");
  const { watchChanges } = await server.ssrLoadModule("/src/ai/dataChanges.ts");
  const subscription = watchChanges("board", 1, change => notifications.push(...change.affectedIds));
  await subscription.ready;
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  let seq = 0;
  commands.agentRequest = async input => {
    const { op, value } = JSON.parse(input);
    if (op === "status") return JSON.stringify({ enabled: true, profile: "p", providers: [provider] });
    if (op === "stage") {
      tickets.set(String(++seq), value);
      return JSON.stringify(String(seq));
    }
    if (op === "commit") {
      const effect = tickets.get(value);
      assert.equal(effect.undoable, false);
      assert.equal(effect.before, saved);
      saved = effect.after;
      tickets.delete(value);
      return JSON.stringify({ token: null, change: { pluginId: "board", revision: 1, changeId: value,
        documents: {}, affectedIds: effect.affectedIds, changeType: effect.changeType } });
    }
    if (op === "cancel") tickets.delete(value);
    return "null";
  };
  const broker = new Broker();
  const request = brokerClient(t, broker);
  t.after(async () => {
    subscription.stop();
    broker.dispose();
    await nextTurn();
    delete globalThis.window;
  });
  await request({ type: "list", mentions: ["board"] });
  const calls = [...saved].map(id => ({ name: "board__remove", args: JSON.stringify({ id }) }));
  const result = await request({ type: "execute", calls });
  assert.equal(reviews.length, 2);
  assert.equal(reviews[0].danger, true);
  assert.equal(reviews[0].entries.length, 4);
  assert.deepEqual(reviews[0].entries[0], {
    providerName: "Board", label: "Board · a", detail: "Remove a", review: undefined, changeType: "delete",
  });
  assert.deepEqual(reviews[0].entries[2].review.warnings, []);
  assert.deepEqual(reviews[1].entries[0].review.warnings, ["Also removes a link"]);
  assert.deepEqual(result.map(r => !!r.value?.applied), [false, true, false, true]);
  assert.doesNotMatch(JSON.stringify(result), /warnings|Also removes a link/);
  assert.deepEqual(notifications, ["b", "d"]);
  assert.equal(saved, "ac");
  assert.equal(tickets.size, 0);
});

test("saved edits link to the enabled primary command, regardless of its ID or position", async t => {
  const server = await fixture(t, [{
    name: "fixture-primary-command",
    load(id) {
      if (id.endsWith("/src/ai/Review.tsx")) return "export const ask = async () => [0]";
      if (id.endsWith("/src/ai/mcp.ts")) return `
        export const toolCallKey = name => name;
        export const connection = async () => ({
          tools: [{ name: "add", description: "Add", inputSchema: { properties: {} },
            _meta: { "beam.x21labs.com/access": "write" } }],
          call: async () => ({ _meta: { "beam.x21labs.com/change": {
            label: "Add", detail: "New record", effect: { kind: "storage", key: "items", title: "Record", after: "new" }
          } } }),
        });
      `;
    },
  }]);
  const { Broker } = await server.ssrLoadModule("/src/ai/broker.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const provider = { id: "board", revision: 1, selected: true, tools: true, name: "Board",
    commands: [{ id: "list", title: "List", argument: true }, { id: "open", title: "Overview", argument: false }] };
  const broker = new Broker();
  t.after(() => broker.dispose());
  for (const primaryCommand of ["open", "list", "disabled", null]) {
    commands.agentRequest = async input => {
      const { op } = JSON.parse(input);
      if (op === "status") return JSON.stringify({ enabled: true, profile: "p", providers: [{ ...provider, primaryCommand }] });
      if (op === "stage") return JSON.stringify("ticket");
      if (op === "commit") return JSON.stringify({ token: null, change: {} });
      return "null";
    };
    const request = brokerClient(t, broker);
    await request({ type: "list", mentions: ["board"] });
    const [result] = await request({ type: "execute", calls: [{ name: "board__add", args: "{}" }] });
    assert.equal(result.changedData, true);
    assert.equal(result.open?.command, provider.commands.find(c => c.id === primaryCommand)?.id);
    assert.equal(result.open?.argument, primaryCommand === "list" ? "Record" : undefined);
  }
});

test("widget cleanup handles cancellation, deadlines, unreadable replies and failed startup", async t => {
  const server = await fixture(t);
  const { runWidget } = await server.ssrLoadModule("/src/widgets/worker.ts");
  const input = { plugin: "fixture", spec: {id: "card"}, code: "" };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const revoke = t.mock.method(URL, "revokeObjectURL");
  const workers = mockWorkers();
  t.after(() => { delete globalThis.Worker; delete globalThis.window; });
  for (const reason of ["abort", "timeout", "invalid"]) {
    const controller = new AbortController();
    const result = runWidget(input, controller.signal);
    const worker = workers.at(-1);
    if (reason === "abort") controller.abort();
    if (reason === "timeout") t.mock.timers.tick(3500);
    if (reason === "invalid") worker.onmessageerror();
    await assert.rejects(result, /unavailable/);
    t.mock.timers.tick(3500);
    assert.equal(worker.stopped, 1);
    assert.equal(worker.onmessage, null);
  }
  const save = runWidget(input, new AbortController().signal, "one");
  const worker = workers.at(-1);
  worker.send({ type: "beam.widget.result", record: "saved" });
  assert.equal(await save, "saved");
  assert.equal(worker.stopped, 1);
  globalThis.Worker = class { constructor() { throw Error("startup failed"); } };
  await assert.rejects(runWidget(input, new AbortController().signal), /startup failed/);
  assert.equal(revoke.mock.callCount(), 5);
});

for (const settings of [false, true]) {
  test(`registry refresh reaches search item readers with unchanged preferences (settings=${settings})`, async t => {
    const { commands, workers, session, reload } = await sessionFixture(t, { settings });
    commands.pluginSearchItems = async () => [];
    const worker = await reload();
    worker.send({ type: "render", view: { kind: "list", sections: [] } });
    await session.refresh();
    assert.deepEqual(worker.events, []);
    worker.rpc(1, "search.items", { change: "" });
    await session.refresh();
    assert.equal(workers.at(-1), worker);
    assert.deepEqual(worker.events, [{ type: "preferences_change", preferences: {} }]);
  });
}

test("plugin menus share row actions and only advertise the winning shortcuts", async t => {
  const server = await fixture(t);
  const { resolveActions, rowActions } = await server.ssrLoadModule("/src/plugins/actions.ts");
  const edit = { id: "edit", label: "Edit", keybinding: "mod+KeyE" };
  const row = { id: "a", primaryAction: edit, openAction: edit, actions: [edit],
    trailingAction: { id: "star", label: "Star", keybinding: "shift+mod+KeyF" } };
  const view = { kind: "list", actions: [{ ...edit, id: "other" }, { ...edit, label: "View edit" }] };
  const reserved = ["mod+shift+KeyF"];
  const { availableActions } = resolveActions(view, row, undefined, reserved);
  assert.deepEqual(availableActions.map(a => a.action), [
    edit, { ...row.trailingAction, keybinding: undefined, shortcut: undefined },
    { ...edit, id: "other", keybinding: undefined, shortcut: undefined },
  ]);
  assert.deepEqual(rowActions(row, reserved), availableActions.slice(0, 2).map(a => a.action));
  assert.equal(row.trailingAction.keybinding, "shift+mod+KeyF");
});

test("widget actions share a row and remain individually searchable", async t => {
  const server = await fixture(t);
  const { panelRows } = await server.ssrLoadModule("/src/ActionPanel.tsx");
  const actions = ["Overview", "Activity"].flatMap((title, i) => {
    const widget = { title, visibility_id: "visible" + i, pin_id: "pin" + i };
    return [
      { widget, id: widget.visibility_id, label: (i ? "Show " : "Hide ") + title + " Widget" },
      { widget, id: widget.pin_id, label: "Pin " + title + " Widget on Top" },
    ];
  });
  for (const query of ["", "widgets"]) {
    assert.deepEqual(panelRows(actions, query).map(row => [row.id, row.pin.id]),
      [["visible0", "pin0"], ["visible1", "pin1"]]);
  }
  assert.equal(panelRows(actions, "overview")[0].pin, actions[1]);
  assert.deepEqual(panelRows(actions, "pin"), [actions[1], actions[3]]);
  assert.deepEqual(panelRows(actions, "hide"), [actions[0]]);
  assert.deepEqual(panelRows(actions, "show"), [actions[2]]);
  assert.deepEqual(panelRows(actions.slice(1), "")[0], actions[1]);
});

test("launcher shortcuts and Actions use the same result and respect pending searches", async t => {
  const server = await fixture(t);
  const { launcherActions, previewHint } = await server.ssrLoadModule("/src/launcherActions.ts");
  const { runBoundAction } = await server.ssrLoadModule("/src/shortcuts.ts");
  const { WINDOWS_LAUNCHER_SHORTCUTS: shortcuts } = await server.ssrLoadModule("/src/bindings.ts");
  const calls = [];
  const item = { name: "Example", path: "/fixture", category: "text", previewable: true };
  const context = {
    query: "example", favorites: new Set(), widgets: [], shortcuts, item,
    open: (action, row) => calls.push([action, row.path]), copy: text => calls.push(["copy", text]),
    web: () => calls.push(["web"]), preview: row => calls.push(["preview", row.path]),
  };
  const key = (code, extra = {}) => ({ code, key: code, ctrlKey: true, shiftKey: true, altKey: false, metaKey: false,
    preventDefault() {}, stopPropagation() {}, ...extra });
  const actions = launcherActions(context);
  for (const [id, event] of [
    ["reveal", key("KeyR")], ["open-in-terminal", key("KeyT")], ["copy-path", key("KeyC")],
    ["preview", key("Space", { ctrlKey: false })], ["search-web", key("Enter", { shiftKey: false })],
  ]) {
    calls.length = 0;
    actions.find(a => a.id === id).run();
    assert.ok(runBoundAction(event, actions));
    assert.ok(runBoundAction({ ...event, repeat: true }, actions));
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], calls[0]);
  }
  assert.deepEqual(launcherActions({ ...context, item: undefined }).map(a => a.id), ["search-web"]);
  const app = launcherActions({ ...context, item: { ...item, category: "app", previewable: false } });
  assert.ok(!app.some(a => a.id === "preview" || a.id === "open-in-terminal"));
  for (const [name, category, previewable] of [
    ["Demo.mp4", "video", false], ["song.mp3", "audio", false], ["archive.zip", "archive", false],
    ["photo.heic", "image", false], ["Demo.gif", "image", true], ["report.pdf", "document", true],
    ["report.docx", "document", false], ["code.custom", "other", true],
  ]) {
    const file = { name, path: "/" + name, category, previewable };
    const menu = launcherActions({ ...context, item: file });
    assert.ok(menu.some(a => a.id === "open"));
    assert.equal(menu.some(a => a.id === "preview"), previewable, name);
    assert.equal(Boolean(previewHint(file)), !previewable, name);
  }
  assert.equal(previewHint({ ...item, category: "folder", previewable: false }), undefined);
  const command = { kind: "command", plugin: "fixture", id: "beam.fixture/widget/test/pin", actions: [{ id: "run", label: "Toggle" }] };
  const menu = launcherActions({ ...context, item: command, widgets: [{ id: command.id, label: "Pin", run: assert.fail }],
    run: (row, action) => calls.push([row.id, action]) });
  assert.equal(menu.filter(a => a.label === "Pin").length, 1);
  menu[0].run();
  assert.deepEqual(calls.at(-1), [command.id, "run"]);
});

test("private workers expire after one minute and wait for a validated resume before rendering", async t => {
  const { park, resume, forgetPrivateSession } = await import("../src/plugins/privateSessions.ts");
  globalThis.window = globalThis;
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  t.after(() => { forgetPrivateSession("fixture"); delete globalThis.window; });
  const events = [];
  const session = {
    pluginId: "fixture", commandId: "open", currentView: { privateSession: "open" },
    bind(callbacks) { this.callbacks = callbacks; },
    dispatch(event) { return events.push(event.actionId); },
    terminate() { this.stopped = true; },
  };
  const renders = [];
  const callbacks = { onLoaded() {}, onRender(view) { renders.push(view); } };
  park(session);
  t.mock.timers.tick(59_999);
  assert.equal(resume("fixture", "open", callbacks), session);
  session.callbacks.onLoaded({});
  assert.deepEqual(events, ["session.suspend", "session.resume"]);
  session.callbacks.onRender("stale", 1);
  session.callbacks.onRender("checked", 2);
  assert.deepEqual(renders, ["checked"]);
  park(session);
  t.mock.timers.tick(60_000);
  assert.ok(session.stopped);
  assert.equal(resume("fixture", "open", callbacks), undefined);

  // A sleeping webview may have missed its timer.
  session.stopped = false;
  park(session);
  t.mock.timers.setTime(Date.now() + 60_000);
  assert.equal(resume("fixture", "open", callbacks), undefined);
  assert.ok(session.stopped);
  session.stopped = false;
  session.currentView.privateSession = "locked";
  park(session);
  assert.ok(session.stopped);
});

test("paged provider discovery, folder navigation and ID checks use the read-only channel", async t => {
  const server = await fixture(t);
  const { mentionPage } = await server.ssrLoadModule("/src/ai/broker.ts");
  const { registerTools } = await server.ssrLoadModule("/packages/plugin-sdk/src/tools.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const source = { id: "board", name: "Board", revision: 1, tools: true, selected: true, commands: [{id:"show"}] };
  commands.agentRequest = async () => JSON.stringify({ enabled: true, profile: "fixture", providers: [source] });
  commands.pluginLoadBundle = async () => ({ code: "", revision: 1 });
  const original = globalThis.addEventListener;
  let connect;
  globalThis.addEventListener = (_, handler) => { connect = handler; };
  const folder = {id: "folder1", kind: "folder", title: "North"};
  registerTools({}, ({ids}) => ids.includes(folder.id) ? [folder] : [], undefined, {
    folders: true,
    page: ({parentId}) => parentId === folder.id
      ? { items: [{id:"child",title:"Card"}] } : { items:[folder], nextCursor:"more" },
  });
  globalThis.window = globalThis;
  globalThis.Worker = class {
    postMessage(data, ports) { this.port = ports[0]; connect({data, ports}); }
    terminate() { this.port.close(); }
  };
  t.after(() => {
    if (original) globalThis.addEventListener = original;
    else delete globalThis.addEventListener;
    delete globalThis.Worker;
    delete globalThis.window;
  });
  const page = request => mentionPage(new AbortController().signal, undefined, "board", request);
  const top = await page({ view: "folders", limit: 7, query: "" });
  assert.equal(top.folders, true);
  assert.equal(top.nextCursor, "more");
  assert.deepEqual(top.rows[0].item, folder);
  const below = await page({ view: "children", parentId: folder.id, limit: 7, query: "" });
  assert.equal(below.rows[0].item.id, "child");
  assert.deepEqual((await page({ids:[folder.id]})).rows[0].item, folder);
});
