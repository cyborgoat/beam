import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import defaults from "../default-plugins.lock.json" with { type: "json" };

export async function fetchArchive(pin) {
  const { id, version, downloadUrl, sha256 } = pin;
  if (!/^[a-z][a-z0-9_-]{0,39}$/.test(id) || !/^\d+\.\d+\.\d+$/.test(version) ||
      !/^[0-9a-f]{64}$/.test(sha256)) throw Error("Invalid release archive metadata");
  const url = new URL(downloadUrl);
  if (url.origin !== "https://beam.x21labs.com" ||
      url.pathname !== `/plugins/${id}/v${version}/${id}.beam-plugin`) throw Error("Invalid release URL");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error(`Cannot download ${id} ${version} (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw Error("Checksum mismatch for " + id);
  return bytes;
}

export async function stageDefaults(destination, source) {
  const { inspectArchive } = await import("../apps/website/lib/catalog.mjs");
  const seen = new Set();
  await mkdir(destination, { recursive: true });
  if (!source) await writeFile(path.join(destination, "default-plugins.lock.json"), JSON.stringify(defaults));
  for (const pin of defaults) {
    const { id, version, sha256 } = pin;
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(id) || seen.has(id)) throw Error("Invalid default plugin ID " + id);
    seen.add(id);
    const file = id + ".beam-plugin";
    const bytes = source ? await readFile(path.join(source, id, file)) : await fetchArchive(pin);
    const { entry } = await inspectArchive(bytes, id);
    if (entry.id !== id || entry.version !== version || entry.sha256 !== sha256)
      throw Error("Default plugin does not match lockfile: " + id);
    const folder = source ? destination : path.join(destination, id);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, file), bytes);
    console.log("Verified", id, version, sha256);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await stageDefaults(process.argv[2]);
