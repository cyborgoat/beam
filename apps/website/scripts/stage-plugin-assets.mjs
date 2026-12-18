import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkUpgrade, discoverPlugins } from "../lib/catalog.mjs";

const root = path.resolve(import.meta.dirname, "..");
const dev = process.argv.includes("--dev");
const out = path.join(root, "public");
const pluginsOut = path.join(out, "plugins");
const previewsOut = path.join(out, "plugin-previews");
const previous = new Map();

if (process.argv.includes("--production")) {
  const response = await fetch("https://beam.x21labs.com/plugins/catalog.json?check=" + Date.now(), {
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error("Cannot check published versions: HTTP " + response.status);
  for (const entry of (await response.json()).plugins) previous.set(entry.id, entry);
}

// Generate pages, previews and downloads from the exact same archive bytes.
await rm(pluginsOut, { recursive: true, force: true });
await rm(previewsOut, { recursive: true, force: true });
const plugins = [];
for await (const { entry, bytes, files } of discoverPlugins(path.resolve(root, "../.."))) {
  checkUpgrade(previous.get(entry.id), entry);
  const download = new URL(entry.downloadUrl);
  if (dev) entry.downloadUrl = download.pathname + download.search;
  const destination = path.join(pluginsOut, entry.id);
  const versionDir = path.join(destination, entry.version);
  await mkdir(versionDir, { recursive: true });
  await writeFile(path.join(versionDir, entry.id + ".beam-plugin"), bytes);
  await writeFile(path.join(versionDir, "plugin.zip"), bytes);
  await writeFile(path.join(destination, "latest.json"), JSON.stringify(entry, null, 2));
  for (const preview of entry.previews) {
    await mkdir(path.join(previewsOut, entry.id), { recursive: true });
    await writeFile(path.join(out, preview.url), files["previews/" + path.basename(preview.url)]);
  }
  plugins.push(entry);
  console.log(entry.id, entry.version, entry.sha256);
}
const catalog = { updatedAt: new Date().toISOString(), revision: process.env.BEAM_PLUGINS_SHA, plugins };
await writeFile(path.join(pluginsOut, "catalog.json"), JSON.stringify(catalog, null, 2));
