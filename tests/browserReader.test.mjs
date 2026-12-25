import assert from "node:assert/strict";
import test from "node:test";
import { readTab } from "../apps/browser-extension/capture.mjs";

test("an approved tab returns metadata first and requires the same document to capture text", async () => {
  const url = "https://docs.example.org/plan?org=a#tasks";
  const tab = { id: 2, url };
  let allowed = true;
  const injected = [];
  const api = {
    permissions: { contains: async () => allowed },
    tabs: { query: async () => [{ id: 1, url, incognito: true }, tab] },
    scripting: { executeScript: async request => {
      injected.push(request);
      return [{ frameId: 0, documentId: "original", result: request.args ? { text: "Visible" } : { url, title: "Plan" } }];
    } },
  };
  const meta = await readTab({ url }, api);
  assert.deepEqual(meta, { document: "2:original", title: "Plan" });
  assert.deepEqual(injected[0].target, { tabId: 2 });
  const approved = { url, document: meta.document };
  assert.deepEqual(await readTab(approved, api), { text: "Visible" });
  assert.deepEqual(injected[1].target, { tabId: 2, documentIds: ["original"] });
  allowed = false;
  assert.equal(await readTab(approved, api), null);
  allowed = true;
  tab.url = url.replace("#tasks", "#other");
  assert.equal(await readTab(approved, api), null);
  assert.equal(injected.length, 2);
});
