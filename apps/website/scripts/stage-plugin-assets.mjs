import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fetchArchive } from "../../../scripts/default-plugins.mjs";
import defaults from "../../../default-plugins.lock.json" with { type: "json" };
import nextEnv from "@next/env";
import { publishedPlugins } from "./dev-catalog.mjs";
import { checkUpgrade, discoverPlugins, versionDirectory } from "../lib/catalog.mjs";

const root = path.resolve(import.meta.dirname, "..");
const production = process.argv.includes("--production");
const dev = !production && process.argv.includes("--dev");
const out = path.join(root, "public");
const pluginsDir = path.join(out, "plugins");
const previous = new Map();
const builtins = new Set((process.env.BEAM_BUILTIN_PLUGINS ?? "").split(","));

// Staging runs before the Next.js CLI loads the website's environment files.
nextEnv.loadEnvConfig(root, dev);

// Retain each previously pinned release asset even after the catalog advances.
const retained = new Map();
if (production) {
  const get = file => fetch("https://beam.x21labs.com/plugins/" + file + "?check=" + Date.now(), {
    signal: AbortSignal.timeout(30000),
  });
  let response = await get("catalog-v2.json");
  if (response.status === 404) response = await get("catalog.json");
  if (!response.ok) throw new Error("Cannot check published versions: HTTP " + response.status);
  const published = await response.json();
  for (const entry of published.plugins) previous.set(entry.id, entry);
  for (const pin of published.releaseArchives ?? []) retained.set(pin.downloadUrl, pin);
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
    const cached = await readFile(path.join(pluginsDir, "catalog-v2.json"), "utf8").then(JSON.parse).catch(() => null);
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
    checkUpgrade(previous.get(entry.id), entry);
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
  if (production) {
    for (const pin of defaults) {
      if (plugins.some(entry => entry.sha256 === pin.sha256) || previous.get(pin.id)?.sha256 === pin.sha256)
        retained.set(pin.downloadUrl, pin);
    }
    for (const pin of retained.values()) {
      if (plugins.some(entry => entry.sha256 === pin.sha256)) continue;
      const bytes = await fetchArchive(pin);
      const folder = path.join(pluginsOut, pin.id, versionDirectory(pin.version));
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, pin.id + ".beam-plugin"), bytes);
    }
  }
  const catalog = { updatedAt: new Date().toISOString(), revision, plugins };
  await writeFile(path.join(pluginsOut, "catalog-v2.json"), JSON.stringify({
    ...catalog, releaseArchives: [...retained.values()],
  }, null, 2));
  // Older clients reject the entire registry if it lists a formerly reserved ID.
  const legacy = plugins.filter(p => !["calculator", "quicklinks"].includes(p.id) && !p.permissions.includes("search:live"));
  await writeFile(path.join(pluginsOut, "catalog.json"), JSON.stringify({ ...catalog, plugins: legacy }, null, 2));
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
