import type { MetadataRoute } from "next";
import { listSitePlugins } from "@/lib/plugins";
import { docPages } from "@/lib/documentation";
import { site } from "@/lib/site";
import { localizedPath } from "@/lib/i18n";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ["/", "/plugins", ...listSitePlugins().map(plugin => plugin.detailPath)];
  const paths = [...pages, ...pages.map(path => localizedPath(path, "zh-CN")), "/docs", ...docPages.map(page => page.path)];
  return paths.map(path => ({ url: site + path }));
}
