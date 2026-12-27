import { hasTranslation, localizedPath, translator } from "./i18n";
import type { Metadata } from "next";

export const site = "https://beam.x21labs.com";
export const repository = "https://github.com/x21labs/beam";
export const guidePath = "/docs/file-search";
export const installGuidePath = "/docs/install";
export const pluginGuidePath = "/docs/build-a-plugin";
export const description =
  "Beam is a free, open-source launcher for macOS and Windows. Search local files offline, preview PDFs, launch apps and run commands from your keyboard.";

export function pageMetadata(path: string, title: string, description: string): Metadata {
  const locale = path.startsWith("/zh-CN") ? "zh-CN" : "en";
  const t = translator(locale);
  return {
    title,
    description,
    alternates: {
      canonical: path,
      languages: hasTranslation(path) ? {
        en: localizedPath(path, "en"), "zh-CN": localizedPath(path, "zh-CN"),
      } : undefined,
    },
    openGraph: {
      title,
      description,
      url: path,
      siteName: "Beam",
      locale: locale === "zh-CN" ? "zh_CN" : "en_US",
      type: "website",
      images: [{ url: "/social.png", width: 1200, height: 630, alt: t("Beam desktop launcher") }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/social.png"] },
  };
}
