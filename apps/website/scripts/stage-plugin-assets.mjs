#!/usr/bin/env node
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { discoverPlugins } from "../lib/catalog.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const websiteRoot = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(websiteRoot, "../..");
const dev = process.argv.includes("--dev");
const outDir = path.join(websiteRoot, dev ? "public" : "out");
const pluginsOut = path.join(outDir, "plugins");


async function zipPlugin(sourceDir, destination) {
  await rm(destination, { force: true });
  const cwd = sourceDir;
  const archiveName = path.basename(destination);
  const parent = path.dirname(destination);
  await mkdir(parent, { recursive: true });

  // Prefer system zip for deterministic folder layout (manifest.json + dist/).
  const result = spawnSync(
    "zip",
    ["-r", "-q", destination, "manifest.json", "dist"],
    { cwd, encoding: "utf8" },
  );
  if (result.status !== 0) {
    // Fallback: write a minimal zip via Node if `zip` is unavailable.
    const require = createRequire(import.meta.url);
    let JSZip;
    try {
      JSZip = require("jszip");
    } catch {
      throw new Error(
        `Failed to create plugin zip (${archiveName}). Install the zip CLI or jszip.\n${result.stderr || result.error || ""}`,
      );
    }
    const zip = new JSZip();
    zip.file("manifest.json", await readFile(path.join(sourceDir, "manifest.json")));
    zip.file("dist/index.js", await readFile(path.join(sourceDir, "dist", "index.js")));
    const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    await writeFile(destination, buffer);
  }
}

async function main() {
  if (!existsSync(outDir)) {
    throw new Error(`Website export missing at ${outDir}. Run the Next build first.`);
  }

  const build = spawnSync("pnpm", ["build:plugins"], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: "inherit",
  });
  if (build.status !== 0) {
    throw new Error("Failed to build plugins for CDN staging.");
  }

  await mkdir(pluginsOut, { recursive: true });
  const plugins = [];
  for (const { source, entry } of discoverPlugins(path.join(repoRoot, "plugins"))) {
    const download = new URL(entry.downloadUrl);
    if (dev) entry.downloadUrl = download.pathname + download.search;
    const destination = path.join(pluginsOut, entry.id);
    const versionDir = path.join(destination, entry.version);
    const archive = path.join(versionDir, path.basename(download.pathname));
    await zipPlugin(source, archive);
    // Older clients may still have the previous catalog cached.
    await copyFile(archive, path.join(versionDir, "plugin.zip"));
    await writeFile(path.join(destination, "latest.json"), JSON.stringify(entry, null, 2));
    plugins.push(entry);
  }
  const catalog = { updatedAt: new Date().toISOString(), plugins };
  await writeFile(path.join(pluginsOut, "catalog.json"), JSON.stringify(catalog, null, 2));
  console.log(`[plugins-cdn] Wrote ${path.relative(repoRoot, path.join(pluginsOut, "catalog.json"))}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
