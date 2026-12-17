import { packageFiles, validateManifest } from "../../../scripts/plugin-manifest.mjs";
import { pluginSources } from "../../../scripts/plugin-sources.mjs";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

export function discoverPlugins(beamRoot) {
  const root = pluginSources(beamRoot);
  const results = [];
  const ids = new Set();
  for (const folder of readdirSync(root).sort()) {
    const source = path.join(root, folder);
    const manifest = path.join(source, "manifest.json");
    if (folder.startsWith(".") || !existsSync(manifest)) continue;
    const spec = validateManifest(JSON.parse(readFileSync(manifest, "utf8")), folder);
    const {
      id,
      name,
      description = "",
      version,
      icon = "puzzle",
      permissions = [],
      commands,
    } = spec;
    if (ids.has(id)) {
      throw new Error("Duplicate plugin in " + folder);
    }
    ids.add(id);
    const file = path.join(source, "showcase.json");
    const showcase = spec.showcase || existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    const detailPath = "/plugins/" + id;
    const base = "https://beam.x21labs.com" + detailPath + "/" + version;
    // A same-version rebuild must bypass previously cached immutable downloads.
    const download = new URL(base + "/" + id + ".beam-plugin");
    const revision = [process.env.GITHUB_SHA, process.env.BEAM_PLUGINS_SHA].filter(Boolean).join("-");
    if (revision) download.searchParams.set("rev", revision);
    const previews = (showcase.previews ?? []).map(({ label, alt, file }) => {
      if (!/^[\w-]+\.webp$/.test(file) || !existsSync(path.join(source, "previews", file))) {
        throw new Error("Invalid preview in " + folder);
      }
      return { label, alt, url: "/plugin-previews/" + id + "/" + file };
    });
    results.push({
      source,
      files: packageFiles(spec, showcase),
      entry: {
        id,
        name,
        description,
        icon,
        version,
        permissions,
        detailPath,
        downloadUrl: download.href,
        about: showcase.about ?? "",
        examples: showcase.examples ?? [],
        previews,
        commands: commands.map(({ name, subtitle = "", alias = "" }) => ({ name, subtitle, alias })),
      },
    });
  }
  if (!results.length) throw new Error("No plugin manifests found in " + root);
  return results;
}
