import { nativePlugins } from "../../../src/nativePlugins";
import path from "node:path";
import { discoverPlugins } from "./catalog.mjs";

interface Presentation {
  id: string;
  name: string;
  description: string;
  icon: string;
  permissions: string[];
  detailPath: string;
  about: string;
  examples: { input: string; description: string }[];
  previews: { label: string; alt: string; url: string }[];
  commands: { name: string; subtitle: string; alias: string }[];
}

export type SitePlugin = Presentation &
  ({ builtin: true } | { builtin: false; version: string; downloadUrl: string; installUrl: string });

export function listSitePlugins(): SitePlugin[] {
  const builtins: SitePlugin[] = nativePlugins.map((plugin) => ({
    ...plugin,
    builtin: true,
    detailPath: "/plugins/" + plugin.id,
    permissions: [],
    commands: [],
    previews: plugin.previews.map((label, index) => ({
      label,
      alt: plugin.name + " in Beam — " + label,
      url: "/builtins/" + plugin.id + "-" + index + ".webp",
    })),
  }));
  const downloads = discoverPlugins(path.join(process.cwd(), "../../plugins")).map(({ entry }) => ({
    ...entry,
    builtin: false as const,
    installUrl: "beam://plugin/install?id=" + entry.id,
  }));
  return [...builtins, ...downloads];
}

export function getSitePlugin(id: string) {
  return listSitePlugins().find((plugin) => plugin.id === id);
}
