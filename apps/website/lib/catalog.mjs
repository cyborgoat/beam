import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import semver from "semver";
import sharp from "sharp";
import { packageFiles, validateManifest } from "../../../scripts/plugin-manifest.mjs";
import { pluginSources } from "../../../scripts/plugin-sources.mjs";

const MiB = 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

export function versionDirectory(version) {
  return "v" + version;
}

// An archive can follow a renamed plugin while updates keep the original ID.
export function archiveName(id, name, folder) {
  if (folder !== id && (typeof name !== "string" || folder !== name.toLowerCase() || !/^[a-z][a-z0-9_-]{0,63}$/.test(folder))) {
    throw new Error("Mismatched plugin folder for " + id);
  }
  return folder + ".beam-plugin";
}

export async function inspectArchive(bytes, folder) {
  if (bytes.length > 25 * MiB) throw new Error("Archive exceeds the website's 25 MiB limit");
  const names = new Set();
  let remaining = 32 * MiB;
  const files = unzipSync(bytes, {
    filter({ name, originalSize }) {
      if (names.has(name) || names.size >= 12) throw new Error("Duplicate or excess file " + name);
      names.add(name);
      const limit = name === "dist/index.js" ? 4 * MiB :
        name === "icon.webp" ? 24 * 1024 : name === "showcase.json" ? 65536 : name.startsWith("previews/") ? MiB : remaining;
      remaining -= originalSize;
      if (remaining < 0 || originalSize > limit) throw new Error("Package size limit exceeded for " + name);
      return true;
    },
  });
  const json = name => JSON.parse(decoder.decode(files[name]));
  const spec = validateManifest(json("manifest.json"), folder);
  const { id, name, description = "", version, icon = "puzzle", permissions = [], commands } = spec;
  if (id === "ai-chat") throw new Error("Beam AI is reserved for the desktop.");
  if (!semver.valid(version) || version.startsWith("v")) throw new Error("Expected a semantic version for " + id);
  const showcase = spec.showcase ? json(spec.showcase) : {};
  const expected = packageFiles(spec, showcase);
  if (names.size !== expected.length || expected.some(file => !names.has(file))) {
    throw new Error("Archive contents do not match the manifest for " + id);
  }
  if (!decoder.decode(files[spec.entry]).trim()) throw new Error("Empty worker for " + id);
  const iconWebp = spec.iconFile ? await catalogIcon(files[spec.iconFile]) : undefined;
  const previews = [];
  for (const { file, label, alt } of showcase.previews ?? []) {
    const image = sharp(files["previews/" + file], { limitInputPixels: 3072 * 3072 });
    const info = await image.metadata();
    if (info.format !== "webp" || info.pages > 1 || info.delay || info.width > 3072 || info.height > 3072) {
      throw new Error("Expected a static WebP up to 3072 × 3072 for " + file);
    }
    await image.raw().toBuffer();
    previews.push({ label, alt, url: "/plugin-previews/" + id + "/" + file });
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const group = spec.aliasGroup;
  const detailPath = "/plugins/" + id;
  const download = new URL(detailPath + "/" + versionDirectory(version) + "/" + archiveName(id, name, folder), "https://beam.x21labs.com");
  download.searchParams.set("rev", sha256);
  return {
    bytes, files,
    entry: {
      id, name, description, icon, iconWebp, version, permissions, detailPath, sha256,
      ...(spec.previousId && { previousId: spec.previousId }),
      ...(spec.legacyIds?.length && { legacyIds: spec.legacyIds }),
      downloadUrl: download.href,
      tools: spec.tools === true,
      widgets: (spec.widgets ?? []).map(({ title, description }) => ({ title, description })),
      savedCommands: !!spec.registeredCommands,
      about: showcase.about ?? "",
      examples: showcase.examples ?? [],
      previews,
      commands: commands.map(({ id, name, subtitle = "", alias = "", keywords = [] }) => ({
        id, name, subtitle, alias, keywords,
        shortcuts: group ? [group.subcommands, spec.subcommandPaths]
          .flatMap(map => map && Object.hasOwn(map, id) ? map[id] : [])
          .map(path => group.alias + " " + path) : [],
      })),
    },
  };
}

export function checkUpgrade(previous, entry) {
  if (!previous || semver.gt(entry.version, previous.version)) return;
  if (entry.version === previous.version && entry.sha256 === previous.sha256) return;
  throw new Error(entry.id + " must increase its manifest version above " + previous.version);
}

// Catalog art can change without replacing a checksum-pinned plugin archive.
export async function catalogIcon(bytes) {
  if (bytes.length > 24 * 1024) throw new Error("Catalog icon exceeds 24 KiB");
  const image = sharp(bytes, { limitInputPixels: 128 * 128 });
  const info = await image.metadata();
  if (info.format !== "webp" || info.pages > 1 || info.delay || info.width !== 128 || info.height !== 128) {
    throw new Error("Expected a static 128×128 WebP catalog icon");
  }
  await image.raw().toBuffer();
  return Buffer.from(bytes).toString("base64");
}

export async function* discoverPlugins(beamRoot) {
  const root = pluginSources(beamRoot);
  const ids = new Set();
  for (const folder of readdirSync(root).sort()) {
    const source = path.join(root, folder);
    if (folder.startsWith(".") || !statSync(source).isDirectory()) continue;
    const archives = readdirSync(source).filter(name => name.endsWith(".beam-plugin"));
    if (!archives.length && !existsSync(path.join(source, "manifest.json"))) continue;
    if (archives.length !== 1) throw new Error("Expected one .beam-plugin in " + source + ". Run pnpm build in beam-plugins.");
    const file = path.join(source, archives[0]);
    if (statSync(file).size > 25 * MiB) throw new Error("Archive too large for website: " + file);
    const plugin = await inspectArchive(readFileSync(file), folder);
    const { id, name } = plugin.entry;
    if (archives[0] !== archiveName(id, name, folder) || ids.has(id)) throw new Error("Mismatched or duplicate plugin ID " + id);
    const icon = path.join(source, "icon.webp");
    if (!plugin.entry.iconWebp && existsSync(icon)) {
      if (statSync(icon).size > 24 * 1024) throw new Error("Catalog icon too large for " + id);
      plugin.entry.iconWebp = await catalogIcon(readFileSync(icon));
    }
    ids.add(id);
    yield plugin;
  }
  if (!ids.size) throw new Error("No plugin archives found in " + root);
}
