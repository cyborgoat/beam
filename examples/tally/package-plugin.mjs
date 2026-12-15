import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { zipSync } from "fflate";

const output = resolve("tally.beam-plugin");
const archive = zipSync({
  "manifest.json": readFileSync("manifest.json"),
  "dist/index.js": readFileSync("dist/index.js"),
});
writeFileSync(output, archive);
console.log(`In Beam, open Settings → Plugins → Install from File… and select\n${output}`);
