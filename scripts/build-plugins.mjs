import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pluginSources } from "./plugin-sources.mjs";

const root = path.resolve(import.meta.dirname, "..");
if (process.argv.includes("--prepare-desktop")) {
  // Build the first-party worker independently of any plugin checkout.
  const resources = path.join(root, "src-tauri/resources/plugins");
  fs.mkdirSync(resources, { recursive: true });
  for (const name of fs.readdirSync(resources)) {
    if (name !== ".gitkeep") fs.rmSync(path.join(resources, name), { recursive: true, force: true });
  }
  if (process.env.BEAM_DEFAULT_PLUGINS_DIR) {
    const { stageDefaults } = await import("./default-plugins.mjs");
    await stageDefaults(resources, process.env.BEAM_DEFAULT_PLUGINS_DIR);
  }
  const { build } = await import("vite");
  const source = path.join(root, "packages/ai-chat");
  const outDir = path.join(resources, "ai-chat");
  await build({
    configFile: false,
    logLevel: "warn",
    resolve: { alias: { "@x21labs/beam-plugin-sdk": path.join(root, "packages/plugin-sdk/src/index.ts") } },
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      target: "es2022",
      outDir,
      lib: {
        entry: path.join(source, "src/index.ts"),
        formats: ["iife"],
        name: "BeamChat",
        fileName: () => "dist/index.js",
      },
    },
  });
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "manifest.json"), "utf8"));
  manifest.version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest));
  fs.copyFileSync(path.join(source, "icon.webp"), path.join(outDir, "icon.webp"));
} else {
  // Explicit convenience command for developers with a plugin checkout.
  const checkout = path.dirname(pluginSources(root));
  if (!fs.existsSync(path.join(checkout, "scripts/build.mjs")))
    throw new Error("Expected a beam-plugins checkout.");
  execFileSync(process.execPath, ["scripts/build.mjs"], { cwd: checkout, stdio: "inherit" });
}
