import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pluginSources } from "./plugin-sources.mjs";

const root = path.resolve(import.meta.dirname, "..");
if (process.argv.includes("--prepare-desktop")) {
  // Desktop preparation never reads or builds downloadable packages.
  const resources = path.join(root, "src-tauri/resources/plugins");
  fs.mkdirSync(resources, { recursive: true });
  for (const name of fs.readdirSync(resources)) {
    if (name !== ".gitkeep") fs.rmSync(path.join(resources, name), { recursive: true, force: true });
  }
} else {
  // Explicit convenience command for developers with a plugin checkout.
  const checkout = path.dirname(pluginSources(root));
  if (!fs.existsSync(path.join(checkout, "scripts/build.mjs"))) throw new Error("Expected a beam-plugins checkout.");
  execFileSync(process.execPath, ["scripts/build.mjs"], { cwd: checkout, stdio: "inherit" });
}
