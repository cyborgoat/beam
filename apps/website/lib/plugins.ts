import path from "node:path";
import { discoverPlugins } from "./catalog.mjs";

export interface SitePlugin {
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
  version: string;
  downloadUrl: string;
  installUrl: string;
}

export function listSitePlugins(): SitePlugin[] {
  return discoverPlugins(path.join(process.cwd(), "../../plugins")).map(({ entry }) => ({
    ...entry,
    installUrl: "beam://plugin/install?id=" + entry.id,
  }));
}

export function getSitePlugin(id: string) {
  return listSitePlugins().find((plugin) => plugin.id === id);
}
