import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import { resolve } from "node:path";

test("worker startup, dialog deadlines and session isolation", async t => {
  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@beam/plugin-sdk": resolve("packages/plugin-sdk/src/index.ts") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { PluginSession } = await server.ssrLoadModule("/src/plugins/runtime.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const workers = [];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.window = globalThis;
  globalThis.Worker = class {
    messages = [];
    constructor() { workers.push(this); }
    postMessage(message) { this.messages.push(message); }
    send(data) { this.onmessage({ data }); }
    terminate() { this.stopped = true; }
  };
  const errors = [];
  const renders = [];
  commands.pluginLoadBundle = async () => ({ permissions: ["files:pick"], code: "", revision: 1, preferences: {} });
  let finish;
  commands.pluginPickFiles = () => new Promise(resolve => { finish = resolve; });
  const session = new PluginSession("fixture", "demo", null, {
    onLoading() {}, onLoaded() {}, onError: message => errors.push(message), onRender: view => renders.push(view),
  });
  t.after(() => { session.terminate(); delete globalThis.Worker; delete globalThis.window; });
  const reload = async () => { await session.refresh(true); return workers.at(-1); };
  const ready = { type: "ready", protocolVersion: 1, capabilities: ["eventAck"] };
  const render = { type: "render", view: { kind: "list", sections: [] } };
  const stalled = await reload();
  t.mock.timers.tick(10_000);
  assert.ok(stalled.stopped);
  assert.match(errors.pop(), /ready/);
  const slow = await reload();
  slow.send(ready);
  t.mock.timers.tick(35_000);
  assert.match(errors.pop(), /initializing/);
  const worker = await reload();
  worker.send(ready);
  assert.equal(worker.messages[0].type, "mount");
  worker.send({ type: "rpc", id: 1, method: "notes.choose" });
  assert.match(worker.messages.at(-1).error, /permission/);
  worker.send({ type: "rpc", id: 2, method: "files.pick" });
  t.mock.timers.tick(60_000);
  assert.ok(!worker.stopped);
  finish([]);
  await Promise.resolve();
  assert.equal(worker.messages.at(-1).ok, true);
  worker.send(render);
  t.mock.timers.tick(310_000);
  assert.equal(errors.length, 0);
  const fresh = await reload();
  worker.send(render);
  assert.equal(renders.length, 1);
  fresh.send(ready);
  fresh.send(render);
  session.dispatch({ type: "search_change", value: "a" });
  session.dispatch({ type: "search_change", value: "ab" });
  fresh.send({ ...render, eventId: 2 });
  fresh.send({ ...render, eventId: 1 });
  assert.equal(renders.length, 3);
  fresh.onerror({ message: "crash" });
  assert.ok(fresh.stopped);
  assert.equal(errors.pop(), "crash");
  const hung = await reload();
  hung.send(ready);
  hung.send({ type: "rpc", id: 3, method: "files.pick" });
  t.mock.timers.tick(305_000);
  assert.ok(hung.stopped);
});
