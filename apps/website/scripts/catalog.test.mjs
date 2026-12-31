import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { publishedPlugins } from "./dev-catalog.mjs";
import { zipSync, strToU8 } from "fflate";
import sharp from "sharp";
import { catalogIcon, checkUpgrade, inspectArchive } from "../lib/catalog.mjs";
import fixture from "../../../tests/fixtures/plugin-manifests.json" with { type: "json" };

function archive(patch = {}, extra = {}) {
  return zipSync({
    "manifest.json": strToU8(JSON.stringify({ ...fixture.base, ...patch })),
    "dist/index.js": strToU8("// fixture"),
    ...extra,
  });
}

test("catalog preserves earlier identities across multiple renames", async () => {
  const ids = { previousId: "middle", legacyIds: ["original"] };
  const { entry } = await inspectArchive(archive(ids), fixture.base.id);
  assert.equal(entry.previousId, ids.previousId);
  assert.deepEqual(entry.legacyIds, ids.legacyIds);
  await assert.rejects(inspectArchive(archive({ ...ids, legacyIds: ["middle"] }), fixture.base.id));
});

test("catalog groups shortcuts by their destination command", async () => {
  const { entry } = await inspectArchive(archive({
    commands: [{ id: "add", name: "Add", keywords: ["create"] }, { id: "view", name: "Records" }],
    aliasGroup: { alias: "rec", subcommands: { add: ["new"], view: ["all", "browse"] } },
    subcommandPaths: { add: ["items create"], view: ["items list"] },
  }), "fixture");
  assert.deepEqual(entry.commands.map(command => command.keywords), [["create"], []]);
  assert.ok(entry.commands.every(command => !command.alias));
  assert.deepEqual(entry.commands.map(command => command.shortcuts), [["rec new", "rec items create"], ["rec all", "rec browse", "rec items list"]]);
});

test("catalog distinguishes AI tools from commands and uses fresh versioned paths", async () => {
  const { entry } = await inspectArchive(archive({ tools: true, version: "0.0.1" }), "fixture");
  assert.equal(entry.tools, true);
  assert.equal(new URL(entry.downloadUrl).pathname, "/plugins/fixture/v0.0.1/fixture.beam-plugin");
  assert.equal((await inspectArchive(archive(), "fixture")).entry.tools, false);
});

test("a display-name archive retains the stable plugin ID and mirrors locally", async () => {
  const bytes = archive({ name: "Records" });
  const { entry } = await inspectArchive(bytes, "records");
  assert.equal(entry.id, "fixture");
  assert.equal(new URL(entry.downloadUrl).pathname, "/plugins/fixture/v1.0.0/records.beam-plugin");
  const mirror = await publishedPlugins(tmpdir(), async url => url === entry.downloadUrl
    ? new Response(bytes) : Response.json({ plugins: [entry] }));
  assert.equal(mirror.plugins[0].entry.downloadUrl, entry.downloadUrl);
  await assert.rejects(inspectArchive(bytes, "Records"), /Mismatched plugin folder/);
});

test("publish widget descriptions and saved command support without internal storage keys", async () => {
  const { entry } = await inspectArchive(archive({
    permissions: ["storage"],
    widgets: [{ id: "day", title: "Day", description: "See today’s records", storageKey: "data" }],
    registeredCommands: { commandId: "show-record" },
  }), "fixture");
  assert.deepEqual(entry.widgets, [{ title: "Day", description: "See today’s records" }]);
  assert.equal(entry.savedCommands, true);
  assert.equal((await inspectArchive(archive(), "fixture")).entry.savedCommands, false);
});

test("published versions are semantic and immutable", async () => {
  const { entry } = await inspectArchive(archive(), "fixture");
  assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  checkUpgrade(undefined, entry);
  checkUpgrade(entry, entry);
  checkUpgrade(entry, { ...entry, version: "1.1.0" });
  assert.throws(() => checkUpgrade(entry, { ...entry, sha256: "changed" }));
  for (const version of ["1.0.0+build", "0.9.0", "1.0.0-beta"]) {
    assert.throws(() => checkUpgrade(entry, { ...entry, version }));
  }
  await assert.rejects(inspectArchive(archive({ version: "dev" }), "fixture"), /semantic/);
});

test("reject broken metadata and unlisted files before publication", async () => {
  await assert.rejects(inspectArchive(archive({ id: "ai-chat" }), "ai-chat"), /reserved/);
  const show = (data, extra = {}) => inspectArchive(archive({ showcase: "showcase.json" }, {
    "showcase.json": strToU8(JSON.stringify(data)), ...extra,
  }), "fixture");
  const example = { input: "demo", description: "Try it" };
  const preview = { label: "Demo", alt: "Demo", file: "demo.webp" };
  await assert.rejects(show({ examples: [{ ...example, preview: { kind: "bad", text: "test" } }] }), /example/);
  await assert.rejects(show({ examples: Array(9).fill(example) }), /eight/);
  await assert.rejects(show({ previews: [preview] }), /contents/);
  await assert.rejects(show({ previews: [preview] }, { "previews/demo.webp": strToU8("invalid") }));
  await assert.rejects(show({ about: "a".repeat(65536) }), /size/);
  await assert.rejects(inspectArchive(archive({}, { "showcase.json": strToU8("{}") }), "fixture"), /contents/);
  await assert.rejects(inspectArchive(archive({}, { "dist/index.js": new Uint8Array(4194305) }), "fixture"), /size/);
});

test("catalog icons are bounded static WebP images", async () => {
  const image = sharp({ create: { width: 128, height: 128, channels: 4, background: "red" } });
  const bytes = await image.webp().toBuffer();
  assert.equal(await catalogIcon(bytes), bytes.toString("base64"));
  await assert.rejects(catalogIcon(await image.png().toBuffer()), /WebP/);
  await assert.rejects(catalogIcon(await image.resize(64).webp().toBuffer()), /128/);
  await assert.rejects(catalogIcon(Buffer.alloc(24577)), /24 KiB/);
});

test("dev mirrors published archives and reuses matching files", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "beam-dev-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bytes = archive();
  const { entry } = await inspectArchive(bytes, "fixture");
  let downloads = 0;
  const request = async url => {
    if (url === "https://beam.x21labs.com/plugins/catalog.json") return Response.json({ plugins: [entry], revision: "fixture" });
    assert.equal(url, entry.downloadUrl);
    downloads++;
    return new Response(bytes);
  };
  await assert.rejects(publishedPlugins(dir, async () => new Response(null, { status: 404 })), /HTTP 404/);
  const result = await publishedPlugins(dir, request);
  assert.equal(result.plugins[0].entry.sha256, entry.sha256);
  assert.equal(result.revision, "fixture");
  const cached = path.join(dir, entry.id, "v" + entry.version);
  await mkdir(cached, { recursive: true });
  await writeFile(path.join(cached, entry.id + ".beam-plugin"), bytes);
  await publishedPlugins(dir, request);
  assert.equal(downloads, 1);
  const url = entry.downloadUrl;
  entry.downloadUrl = url.replace("/v" + entry.version + "/", "/" + entry.version + "/");
  await assert.rejects(publishedPlugins(dir, request), /Unexpected download URL/);
  entry.downloadUrl = url;
  entry.sha256 = "0".repeat(64);
  await assert.rejects(publishedPlugins(dir, request), /does not match/);
});

test("declared package artwork is validated and used for the catalog", async () => {
  const icon = await sharp({ create: { width: 128, height: 128, channels: 3, background: "#061939" } }).webp().toBuffer();
  const spec = { iconFile: "icon.webp" };
  const { entry } = await inspectArchive(archive(spec, { "icon.webp": icon }), "fixture");
  assert.equal(entry.iconWebp, icon.toString("base64"));
  await assert.rejects(inspectArchive(archive(spec), "fixture"), /contents/);
  await assert.rejects(inspectArchive(archive({ iconFile: "../other.webp" }), "fixture"), /iconFile/);
  await assert.rejects(inspectArchive(archive(spec, { "icon.webp": strToU8("invalid") }), "fixture"));
});
