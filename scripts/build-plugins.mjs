import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, normalizePath } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionsDir = path.join(root, "extensions");
const stagedRoot = path.join(root, "src-tauri", "resources", "extensions");
const hostDirectories = ["src", "src-tauri"].map((directory) => normalizePath(path.join(root, directory)) + "/");

fs.mkdirSync(stagedRoot, { recursive: true });

const entries = fs.existsSync(extensionsDir)
  ? fs
      .readdirSync(extensionsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort()
  : [];

for (const name of entries) {
  const pluginDir = path.join(extensionsDir, name);
  const manifestPath = path.join(pluginDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) continue;

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const entryTs = path.join(pluginDir, "src", "index.ts");
  if (!fs.existsSync(entryTs)) {
    throw new Error(`Extension "${name}" is missing src/index.ts`);
  }

  const distDir = path.join(pluginDir, "dist");
  fs.rmSync(distDir, { recursive: true, force: true });
  const pluginSource = normalizePath(pluginDir) + "/";
  const extensionsRoot = normalizePath(extensionsDir) + "/";

  await build({
    configFile: false,
    logLevel: "silent",
    plugins: [{
      name: "beam-plugin-boundary",
      moduleParsed({ id }) {
        if (hostDirectories.some((directory) => id.startsWith(directory)) ||
            (id.startsWith(extensionsRoot) && !id.startsWith(pluginSource))) {
          this.error(`Extension "${manifest.id}" imports ${id}. Use the public @beam/plugin-sdk or an independent dependency.`);
        }
      },
    }],
    resolve: {
      alias: {
        "@beam/plugin-sdk": path.join(root, "packages", "plugin-sdk", "src", "index.ts"),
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

  const stageDir = path.join(stagedRoot, manifest.id);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(stageDir, "dist"), { recursive: true });
  fs.copyFileSync(manifestPath, path.join(stageDir, "manifest.json"));
  fs.copyFileSync(path.join(distDir, "index.js"), path.join(stageDir, "dist", "index.js"));
  console.log(`[plugins] Built and staged "${manifest.id}" (${manifest.version})`);
}
