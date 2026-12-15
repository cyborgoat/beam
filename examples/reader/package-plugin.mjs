import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateManifest } from "../../scripts/plugin-manifest.mjs";
import { zipSync } from "fflate";

const output = resolve("reader.beam-plugin");
const manifest = readFileSync("manifest.json");
validateManifest(JSON.parse(manifest.toString("utf8")), "examples/reader");
const archive = zipSync({
  "manifest.json": manifest,
  "dist/index.js": readFileSync("dist/index.js"),
});
writeFileSync(output, archive);
console.log(`In Beam, open Settings → Plugins → Install from File… and select\n${output}`);
