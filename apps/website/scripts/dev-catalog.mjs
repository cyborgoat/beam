import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { archiveName, catalogIcon, inspectArchive, versionDirectory } from "../lib/catalog.mjs";

const origin = "https://beam.x21labs.com";

// A plain dev checkout has no plugin sources. Mirror the published packages so
// local downloads, previews and the debug desktop registry all stay same-origin.
export async function publishedPlugins(cache, request = fetch) {
  const signal = AbortSignal.timeout(6000);
  async function get(url) {
    const response = await request(url, { signal, redirect: "error" });
    if (!response.ok) throw new Error("HTTP " + response.status + " fetching " + url);
    return response;
  }
  const catalog = await (await get(origin + "/plugins/catalog.json")).json();
  const ids = new Set();
  const plugins = await Promise.all(catalog.plugins.map(async ({ id, name, version, sha256, downloadUrl, iconWebp }) => {
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(id) || ids.has(id) ||
        !/^[0-9][a-zA-Z0-9.+-]{0,31}$/.test(version) || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error("Invalid published plugin entry");
    }
    ids.add(id);
    const url = new URL(downloadUrl, origin);
    const directory = versionDirectory(version);
    const folder = path.basename(url.pathname, ".beam-plugin");
    const filename = archiveName(id, name, folder);
    if (url.origin !== origin || url.pathname !== `/plugins/${id}/${directory}/${filename}`) {
      throw new Error("Unexpected download URL for " + id);
    }
    const file = path.join(cache, id, directory, filename);
    let bytes = await readFile(file).catch(() => null);
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== sha256) {
      const response = await get(url.href);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    const plugin = await inspectArchive(bytes, folder);
    if (plugin.entry.id !== id || plugin.entry.version !== version || plugin.entry.sha256 !== sha256) {
      throw new Error("Published archive does not match catalog for " + id);
    }
    if (!plugin.entry.iconWebp && iconWebp) plugin.entry.iconWebp = await catalogIcon(Buffer.from(iconWebp, "base64"));
    return plugin;
  }));
  return { plugins, revision: catalog.revision };
}
