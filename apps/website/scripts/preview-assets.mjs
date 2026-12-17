import { copyFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { discoverPlugins } from "../lib/catalog.mjs";

const root = "public/plugin-previews";
const plugins = discoverPlugins(path.resolve("../.."));
await rm(root, { recursive: true, force: true });
for (const { source, entry } of plugins) {
  await mkdir(path.join(root, entry.id), { recursive: true });
  for (const preview of entry.previews) {
    await copyFile(path.join(source, "previews", path.basename(preview.url)), "public" + preview.url);
  }
}
