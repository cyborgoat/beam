import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";

test("desktop and SDK sources stay independent of the downloadable catalog", () => {
  const catalogImport = /(?:from\s*|import\s*\(?|include(?:_str|_bytes)?!\s*\(|@import\s*)["'][^"']*beam-plugins\//;
  const literalPluginId = /\b(?:pluginId|plugin_id|plugin\.id(?:\(\))?|plugin\.manifest\.id|module\.id)\s*[!=]={1,2}\s*["'][a-z]/;
  for (const root of ["src", "packages/plugin-sdk/src", "src-tauri/src"]) {
    for (const name of readdirSync(root, { recursive: true })) {
      if (!/\.(?:tsx?|rs|css)$/.test(name)) continue;
      const file = join(root, name);
      const source = readFileSync(file, "utf8");
      assert.doesNotMatch(source, catalogImport, file);
      // Synthetic fixtures may compare literal IDs. In production, discover
      // optional behavior through manifest metadata or a host-owned constant.
      const production = name.endsWith(".rs")
        ? source.replace(/^#\[(?:test|cfg\(test\))\]\s*(?:fn \w+\([^)]*\)|mod tests)\s*\{[\s\S]*?^\}/gm, "")
        : source;
      const match = production.match(literalPluginId);
      assert.ok(!match, file + " branches on a literal plugin ID: " + match?.[0]);
    }
  }
});

test("native capture commands require explicit permission, a known mode and no argument", async () => {
  const { validateManifest } = await import("../scripts/plugin-manifest.mjs");
  const spec = { apiVersion: 1, id: "sample", name: "Sample", version: "1", entry: "dist/index.js" };
  const validate = (command, permissions = ["screen:capture"]) => validateManifest({
    ...spec, permissions, commands: [{ id: "action", name: "Action", acceptsArgument: false, capture: "area", ...command }],
  }, "sample");
  assert.ok(validate({}));
  assert.throws(() => validate({}, []), /command capture/);
  assert.throws(() => validate({ capture: "background" }), /command capture/);
  assert.throws(() => validate({ acceptsArgument: true }), /command capture/);
});

test("capture bindings accept custom keys and labels and reject unknown or incompatible values", async () => {
  const { validateManifest } = await import("../scripts/plugin-manifest.mjs");
  const check = captureSettings => validateManifest({
    apiVersion: 1, id: "sample", name: "Sample", version: "1", entry: "dist/index.js",
    permissions: ["screen:capture"],
    commands: [{ id: "pick", name: "Pick", acceptsArgument: false, capture: "bar" }],
    preferences: [
      { group: "A", key: "route", label: "Route", type: "select", options: ["Paste", "Ask"] },
      { group: "A", key: "pointer", label: "Show", type: "toggle" },
    ],
    captureSettings,
  }, "sample");
  const settings = { actions: ["area"], cursor: "pointer",
    finish: { preference: "route", values: { Paste: "copy", Ask: "preview" } } };
  assert.ok(check(settings));
  for (const bad of [{ actions: [] }, { actions: ["area", "area"] }, { actions: ["upload"] },
    { cursor: "missing" }, { duration: "pointer" }, { quality: settings.finish },
    { finish: { preference: "route", values: { Paste: "copy" } } }]) {
    assert.throws(() => check({ ...settings, ...bad }), /captureSettings/);
  }
});

test("multiple workspace access is opt-in and validated", async () => {
  const { validateManifest } = await import("../scripts/plugin-manifest.mjs");
  const check = scope => validateManifest({
    apiVersion: 1, id: "sample", name: "Sample", version: "1", entry: "dist/index.js",
    permissions: ["workspace:read"], workspace: {extensions:["md"], ...scope},
    commands: [{id:"edit", name:"Edit"}],
  }, "sample");
  assert.ok(check({}));
  assert.ok(check({multiple:true, locationLabel:"Collection location"}));
  assert.throws(() => check({locationLabel:"Collection location"}), /workspace.extensions/);
  assert.throws(() => check({multiple:true, locationLabel:""}), /workspace.extensions/);
  assert.throws(() => check({multiple:"yes"}), /workspace.extensions/);
  assert.throws(() => check({root:"unapproved"}), /workspace.extensions/);
});
