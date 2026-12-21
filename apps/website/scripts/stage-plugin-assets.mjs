import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import nextEnv from "@next/env";
import { publishedPlugins } from "./dev-catalog.mjs";
import { checkUpgrade, discoverPlugins, versionDirectory } from "../lib/catalog.mjs";

const root = path.resolve(import.meta.dirname, "..");
const production = process.argv.includes("--production");
const dev = !production && process.argv.includes("--dev");
const out = path.join(root, "public");
const pluginsDir = path.join(out, "plugins");
const previous = new Map();
let previousRevision;
const builtins = new Set((process.env.BEAM_BUILTIN_PLUGINS ?? "").split(","));

// Staging runs before the Next.js CLI loads the website's environment files.
nextEnv.loadEnvConfig(root, dev);

if (production) {
  const response = await fetch("https://beam.x21labs.com/plugins/catalog.json?check=" + Date.now(), {
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error("Cannot check published versions: HTTP " + response.status);
  const catalog = await response.json();
  previousRevision = catalog.revision;
  for (const entry of catalog.plugins) previous.set(entry.id, entry);
}

async function inputs() {
  if (!dev || process.env.BEAM_PLUGINS_DIR) {
    if (dev) console.log("[plugins] Using local bundles from BEAM_PLUGINS_DIR.");
    return { plugins: discoverPlugins(path.resolve(root, "../..")), revision: process.env.BEAM_PLUGINS_SHA };
  }
  try {
    console.log("[plugins] Using published plugins. Set BEAM_PLUGINS_DIR to preview local builds.");
    return await publishedPlugins(pluginsDir);
  } catch (error) {
    console.warn("[plugins] Could not load published plugins:", error.message);
    const cached = await readFile(path.join(pluginsDir, "catalog.json"), "utf8").then(JSON.parse).catch(() => null);
    if (Array.isArray(cached?.plugins) && cached.plugins.length) {
      console.warn("[plugins] Keeping the previously staged catalog.");
      return null;
    }
    console.warn("[plugins] Starting without plugins. Restart when online to refresh the catalog.");
    return { plugins: [] };
  }
}

async function stage(staging, { plugins: source, revision }) {
  const pluginsOut = path.join(staging, "plugins");
  const previewsOut = path.join(staging, "plugin-previews");
  await mkdir(pluginsOut);
  await mkdir(previewsOut);
  const plugins = [];
  for await (const { entry, bytes, files } of source) {
    if (builtins.has(entry.id)) continue;
    // One production transition between pinned catalog commits. Remove after rollout.
    const prior = previous.get(entry.id);
    const reset = previousRevision === "2f392563aea7ef0381a8670e38eea9223dbdf036" &&
      revision === "066f63d70f5b7501f40be1cf9789aa8c3bc92f84" && builtins.has("ai-chat") &&
      ["color-picker", "quick-notes", "snippets", "todo", "unit-converter"].includes(entry.id) &&
      prior?.version === (entry.id === "quick-notes" ? "0.0.8" : "0.0.7") && entry.version === "0.0.1";
    if (!reset) checkUpgrade(prior, entry);
    const download = new URL(entry.downloadUrl);
    if (dev) entry.downloadUrl = download.pathname + download.search;
    const destination = path.join(pluginsOut, entry.id);
    const versionDir = path.join(destination, versionDirectory(entry.version));
    await mkdir(versionDir, { recursive: true });
    await writeFile(path.join(versionDir, entry.id + ".beam-plugin"), bytes);
    await writeFile(path.join(versionDir, "plugin.zip"), bytes);
    if (entry.iconWebp) await writeFile(path.join(destination, "icon.webp"), Buffer.from(entry.iconWebp, "base64"));
    await writeFile(path.join(destination, "latest.json"), JSON.stringify(entry, null, 2));
    for (const preview of entry.previews) {
      await mkdir(path.join(previewsOut, entry.id), { recursive: true });
      await writeFile(path.join(staging, preview.url), files["previews/" + path.basename(preview.url)]);
    }
    plugins.push(entry);
    console.log(entry.id, entry.version, entry.sha256);
  }
  const catalog = { updatedAt: new Date().toISOString(), revision, plugins };
  await writeFile(path.join(pluginsOut, "catalog.json"), JSON.stringify(catalog, null, 2));
}

const input = await inputs();
if (input) {
  // Leave the last usable catalog intact until all new archives have passed validation.
  const staging = await mkdtemp(path.join(root, ".plugin-stage-"));
  try {
    await stage(staging, input);
    for (const name of ["plugin-previews", "plugins"]) {
      const target = path.join(out, name);
      await rm(target, { recursive: true, force: true });
      await rename(path.join(staging, name), target);
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
