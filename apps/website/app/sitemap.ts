import type { MetadataRoute } from "next";
import { listSitePlugins } from "@/lib/plugins";
import { guidePath, installGuidePath, pluginGuidePath, site } from "@/lib/site";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ["/", installGuidePath, guidePath, pluginGuidePath, "/plugins", ...listSitePlugins().map(plugin => plugin.detailPath)];
  return paths.map(path => ({ url: site + path }));
}
