import type { Metadata } from "next";

export const site = "https://beam.x21labs.com";
export const repository = "https://github.com/x21labs/beam";
export const guidePath = "/guides/file-search";
export const installGuidePath = "/guides/install";
export const pluginGuidePath = "/guides/build-a-plugin";
export const description =
  "Beam is a free, open-source desktop launcher for macOS and Windows. Search local files, launch apps, preview PDFs and run commands from your keyboard.";

export function pageMetadata(path: string, title: string, description: string): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
      siteName: "Beam",
      type: "website",
      images: [{ url: "/social.png", width: 1200, height: 630, alt: "Beam desktop launcher" }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/social.png"] },
  };
}
