import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const site = "https://beam.x21labs.com";
const out = new URL("../out/", import.meta.url);
const staged = path => readFile(new URL(path, out));
const latest = JSON.parse(await staged("downloads/latest.json"));
const digest = data => createHash("sha256").update(data).digest("hex");

async function verify(path, query) {
  const expected = digest(await staged(path));
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(site + "/" + path + "?" + query, {
        redirect: "error", signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw Error("HTTP " + response.status);
      if (digest(new Uint8Array(await response.arrayBuffer())) !== expected) throw Error("Content differs from build");
      console.log("Verified", path, expected);
      return;
    } catch (error) {
      if (attempt >= 5) throw Error("Deployment check failed for " + path, { cause: error });
      await delay(10000);
    }
  }
}

await verify("plugins/catalog.json", "check=" + Date.now());
await verify("downloads/latest.json", "check=" + Date.now());
if (latest.assets.length !== 3) throw Error("Expected all three installers");
for (const asset of latest.assets) {
  await verify(`downloads/${latest.tag_name}/${asset.name}`, "rev=" + asset.id);
}
