import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import beam from "../../package.json" with { type: "json" };
import sdk from "./package.json" with { type: "json" };

process.chdir(import.meta.dirname);
rmSync("dist", { recursive: true, force: true });
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tsc, "--noEmit", "false", "--declaration", "--outDir", "dist"], { stdio: "inherit" });
// Keep the parser self-contained and DOM-free in plugin workers. Plugins
// without a Markdown editor can drop the entire helper during bundling.
await build({ entryPoints: ["src/markdownImages.ts"], bundle: true, format: "esm",
  platform: "neutral", target: "es2022", minify: true, outfile: "dist/markdownImages.js" });
copyFileSync("../../scripts/alias-token.mjs", "dist/alias-token.mjs");
copyFileSync("../../scripts/plugin-manifest.mjs", "dist/manifest.mjs");
copyFileSync("src/manifest.d.mts", "dist/manifest.d.mts");

// Compare the published code and types independently of the desktop version.
const metadata = {
  name: sdk.name,
  description: sdk.description,
  repository: sdk.repository,
  license: sdk.license,
  type: "module",
  sideEffects: false,
  types: "./index.d.ts",
  exports: {
    ".": { types: "./index.d.ts", import: "./index.js" },
    "./manifest": { types: "./manifest.d.mts", import: "./manifest.mjs" },
  },
  publishConfig: { access: "public", registry: "https://registry.npmjs.org/" },
};
const hash = createHash("sha256").update(JSON.stringify(metadata.exports));
for (const file of readdirSync("dist").sort()) {
  hash.update(file).update(readFileSync("dist/" + file));
}
const pkg = { ...metadata, version: beam.version, beamSdkHash: hash.digest("hex") };
writeFileSync("dist/package.json", JSON.stringify(pkg, null, 2) + "\n");
copyFileSync("../../LICENSE", "dist/LICENSE");
copyFileSync("README.md", "dist/README.md");
