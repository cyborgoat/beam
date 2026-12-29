import { readFileSync } from "node:fs";

export interface SitePlugin {
  previousId?: string;
  id: string;
  name: string;
  description: string;
  icon: string;
  iconSrc?: string;
  permissions: string[];
  detailPath: string;
  about: string;
  examples: { input: string; description: string }[];
  previews: { label: string; alt: string; url: string }[];
  commands: { name: string; subtitle: string; alias: string; keywords?: string[]; shortcuts?: string[] }[];
  version: string;
  tools: boolean;
  widgets: { title: string; description: string }[];
  savedCommands: boolean;
  downloadUrl: string;
  installUrl: string;
}

export function listSitePlugins(): SitePlugin[] {
  const catalog: { plugins: (Omit<SitePlugin, "installUrl" | "iconSrc"> & { iconWebp?: string })[] } = JSON.parse(readFileSync("public/plugins/catalog.json", "utf8"));
  return catalog.plugins.map(({ iconWebp, ...entry }) => ({
    ...entry,
    iconSrc: iconWebp ? entry.detailPath + "/icon.webp" : undefined,
    installUrl: "beam://plugin/install?id=" + entry.id,
  }));
}

export function getSitePlugin(id: string) {
  return listSitePlugins().find((plugin) => plugin.id === id);
}
