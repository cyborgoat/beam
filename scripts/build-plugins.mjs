import { packageFiles, validateManifest } from "./plugin-manifest.mjs";
import { pluginSources } from "./plugin-sources.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, normalizePath } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stagedRoot = path.join(root, "src-tauri", "resources", "plugins");
const hostDirectories = ["src", "src-tauri"].map((directory) => normalizePath(path.join(root, directory)) + "/");
const stageBundled = process.argv.includes("--stage-bundled");

fs.mkdirSync(stagedRoot, { recursive: true });

// Desktop ships without bundled plugins by default; keep the resources folder empty.
if (!stageBundled) {
  for (const entry of fs.readdirSync(stagedRoot, { withFileTypes: true })) {
    if (entry.name === ".gitkeep") continue;
    fs.rmSync(path.join(stagedRoot, entry.name), { recursive: true, force: true });
  }
}

// Desktop builds only clear previously staged bundles. Catalog packaging builds the workers.
if (process.argv.includes("--prepare-desktop")) process.exit(0);

const pluginsDir = pluginSources(root);
const sdkEntry = path.join(root, "packages", "plugin-sdk", "src", "index.ts");
const entries = fs.readdirSync(pluginsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
  .map((entry) => entry.name)
  .sort();

const ids = new Set();
for (const name of entries) {
  const pluginDir = path.join(pluginsDir, name);
  const manifestPath = path.join(pluginDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) continue;

  const manifest = validateManifest(JSON.parse(fs.readFileSync(manifestPath, "utf8")), name);
  if (ids.has(manifest.id)) throw new Error("Duplicate plugin " + manifest.id);
  ids.add(manifest.id);
  const entryTs = path.join(pluginDir, "src", "index.ts");
  if (!fs.existsSync(entryTs)) {
    throw new Error(`Plugin "${name}" is missing src/index.ts`);
  }

  const distDir = path.join(pluginDir, "dist");
  fs.rmSync(distDir, { recursive: true, force: true });
  const pluginSource = normalizePath(pluginDir) + "/";
  const pluginsRoot = normalizePath(pluginsDir) + "/";

  await build({
    root: pluginDir,
    configFile: false,
    logLevel: "silent",
    plugins: [{
      name: "beam-plugin-boundary",
      moduleParsed({ id }) {
        if (hostDirectories.some((directory) => id.startsWith(directory)) ||
            (id.startsWith(pluginsRoot) && !id.startsWith(pluginSource))) {
          this.error(`Plugin "${manifest.id}" imports ${id}. Use the public @x21labs/beam-plugin-sdk or an independent dependency.`);
        }
      },
    }],
    resolve: {
      alias: {
        "@x21labs/beam-plugin-sdk": sdkEntry,
        "@beam/plugin-sdk": sdkEntry, // Support packages authored before the npm release.
      },
    },
    build: {
      outDir: distDir,
      emptyOutDir: true,
      target: "es2022",
      minify: false,
      sourcemap: false,
      lib: {
        entry: entryTs,
        formats: ["iife"],
        name: "__beamPluginBundle",
        fileName: () => "index.js",
      },
    },
  });

  if (stageBundled) {
    const stageDir = path.join(stagedRoot, manifest.id);
    fs.rmSync(stageDir, { recursive: true, force: true });
    const showcase = manifest.showcase && JSON.parse(fs.readFileSync(path.join(pluginDir, manifest.showcase), "utf8"));
    for (const file of packageFiles(manifest, showcase)) {
      const destination = path.join(stageDir, file);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(path.join(pluginDir, file), destination);
    }
    console.log(`[plugins] Built and staged "${manifest.id}" (${manifest.version})`);
  } else {
    console.log(`[plugins] Built "${manifest.id}" (${manifest.version})`);
  }
}
