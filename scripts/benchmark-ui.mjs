// Local only. Use a fresh browser profile, synthetic Tauri replies and real sandboxed workers.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { strict as assert } from "node:assert";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const cycles = Number(process.env.BEAM_BENCH_CYCLES ?? 30);
assert.ok(Number.isSafeInteger(cycles) && cycles > 0, "Use a positive number of cycles.");
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];

function fixture(label) {
  const listeners = new Map(), callbacks = new Map();
  let next = 0;
  const result = { id: "beam.fixture/open", plugin: "fixture", name: "Fixture", group: "Fixture",
    version: 1, kind: "command", source: "user", icon: "puzzle", actions: [{ id: "run", label: "Open" }] };
  const bundle = { plugin_id: "fixture", command_id: "open", title: "Fixture", icon: "puzzle", connection_profiles: [], revision: 1, permissions: [],
    preferences: {}, code: `
      onmessage = ({data}) => {
        if (data.type === "mount" || data.type === "event") postMessage({
          type: "render", eventId: data.eventId,
          view: { kind: "detail", title: "Fixture", canGoBack: false, body: "Worker ready", metadata: [] }
        });
        if (data.type === "beam.widget") postMessage({type:"beam.widget.result", view:{text:"Card ready"}});
      };
      postMessage({type:"ready", protocolVersion:1, acknowledgesEvents:true});` };
  window.isTauri = true;
  window.fixtureCallbacks = () => callbacks.size;
  window.emitFixture = event => listeners.get(event)?.({ payload: null });
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener(event, id) { callbacks.delete(id); listeners.delete(event); } };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label } },
    transformCallback(fn) { callbacks.set(++next, fn); return next; },
    unregisterCallback(id) { callbacks.delete(id); },
    async invoke(cmd, args) {
      switch (cmd) {
        case "plugin:event|listen": listeners.set(args.event, callbacks.get(args.handler)); return args.handler;
        case "preferences": return {
          appearance: "light", opacity: 95, section: "appearance", tutorial_completed: true,
          launcher_shortcuts: { actions: "control+KeyK", reveal: "control+KeyR", copy_path: "control+KeyC",
            open_in_terminal: "control+KeyT", search_web: "control+Enter" },
        };
        case "plugin_settings": return { modules: [] };
        case "index_status": return { available_scopes: ["all"], roots: [], app_count: 1, file_count: 0 };
        case "favorites": return { ids: [], results: { rows: [], web: null } };
        case "live_search_bundles": case "installed_plugin_artwork": return [];
        case "search_query": return { query_id: args.queryId, rows: [{item: result, heading: "Commands"}], web: null };
        case "run_command": return { kind: "open_view", value: bundle };
        case "plugin_load_bundle": return bundle;
        case "widget_input": return { spec: { title: "Fixture", id: "card" }, plugin: "fixture",
          revision: 1, preferences: {}, small: false, code: bundle.code };
      }
      return null;
    },
  };
}

async function open(label) {
  const page = await browser.newPage();
  page.on("console", m => { if (m.type() === "error") console.error(m.text()); });
  page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
  page.setDefaultTimeout(4000);
  await page.route("**/*", route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== "http://beam.test" || !(pathname === "/" || pathname.startsWith("/assets/"))) return route.abort();
    return route.fulfill({ path: resolve("dist", pathname === "/" ? "index.html" : pathname.slice(1)) });
  });
  await page.addInitScript(fixture, label);
  await page.goto("http://beam.test");
  return page;
}

async function measure(name, pages) {
  let heap = 0, workers = 0, callbacks = 0;
  for (const page of pages) {
    const session = await page.context().newCDPSession(page);
    await session.send("HeapProfiler.collectGarbage");
    heap += (await session.send("Runtime.getHeapUsage")).usedSize;
    workers += page.workers().length;
    callbacks += await page.evaluate(() => window.fixtureCallbacks());
    await session.detach();
  }
  console.log(name, (heap / 1048576).toFixed(2), "MiB JS heap,", workers, "workers,", callbacks, "callbacks");
  return { workers, callbacks };
}

// Renderer task time is a local comparison, not process-wide CPU usage.
async function measureIdle(pages) {
  const sessions = await Promise.all(pages.map(page => page.context().newCDPSession(page)));
  const sample = async () => Promise.all(sessions.map(async session => {
    const { metrics } = await session.send("Performance.getMetrics");
    const duration = metrics.find(m => m.name === "TaskDuration")?.value;
    assert.ok(Number.isFinite(duration), "Chrome did not report task duration");
    return duration;
  }));
  try {
    await Promise.all(sessions.map(session => session.send("Performance.enable")));
    const before = await sample();
    await new Promise(resolve => setTimeout(resolve, 2000));
    const after = await sample();
    const ms = after.reduce((sum, time, i) => sum + (time - before[i]) * 1000, 0);
    console.log("Idle with", pages.length - 1, "cards:", ms.toFixed(2), "ms renderer task time over 2 s");
  } finally {
    await Promise.all(sessions.map(session => session.detach()));
  }
}

try {
  const launcher = await open("main");
  const search = launcher.getByRole("combobox");
  await search.waitFor();
  await launcher.evaluate(() => window.emitFixture("launcher://summoned"));
  await search.fill("fixture");
  await launcher.getByRole("option").first().waitFor();
  console.log("navigation to first result", Math.round(await launcher.evaluate(() => performance.now())), "ms");
  await search.fill("");
  const idle = await measure("launcher", [launcher]);
  assert.equal(idle.workers, 0);
  const settings = await open("preferences");
  await settings.locator(".theme-grid").waitFor();
  await measure("settings", [settings]);
  await settings.close();
  for (let i = 1; i <= cycles; i++) {
    await search.fill("fixture");
    await launcher.getByRole("option").first().waitFor();
    await search.press("Enter");
    await launcher.getByText("Worker ready").waitFor().catch(async error => {
      console.error(await launcher.locator("body").innerText(), launcher.workers().length);
      throw error;
    });
    if (i === 1) assert.equal((await measure("plugin", [launcher])).workers, 1);
    await launcher.keyboard.press("Escape");
    await search.waitFor();
    if (i % 10 === 0 || i === cycles) assert.deepEqual(await measure("after " + i + " cycles", [launcher]), idle);
  }
  await launcher.evaluate(() => window.emitFixture("launcher://hidden"));
  const pages = [launcher];
  await measure("idle, no widgets", pages);
  await measureIdle(pages);
  for (let i = 1; i <= 5; i++) {
    const card = await open("widget-fixture:card" + i);
    await card.getByText("Card ready").waitFor();
    pages.push(card);
    if (i === 1 || i === 5) assert.equal((await measure("idle with " + i + " cards", pages)).workers, 0);
  }
  await measureIdle(pages);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
