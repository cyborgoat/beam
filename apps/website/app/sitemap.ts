import type { MetadataRoute } from "next";
import { listSitePlugins } from "@/lib/plugins";
import { docPages } from "@/lib/documentation";
import { site } from "@/lib/site";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ["/", "/docs", ...docPages.map(page => page.path), "/plugins", ...listSitePlugins().map(plugin => plugin.detailPath)];
  return paths.map(path => ({ url: site + path }));
}
