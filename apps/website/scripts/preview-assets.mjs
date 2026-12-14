import { copyFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { discoverPlugins } from "../lib/catalog.mjs";

// Keep locally staged packages out of the static export.
await rm("public/plugins", { recursive: true, force: true });
const root = "public/plugin-previews";
await rm(root, { recursive: true, force: true });
for (const { source, entry } of discoverPlugins("../../plugins")) {
  await mkdir(path.join(root, entry.id), { recursive: true });
  for (const preview of entry.previews) {
    await copyFile(path.join(source, "previews", path.basename(preview.url)), "public" + preview.url);
  }
}
