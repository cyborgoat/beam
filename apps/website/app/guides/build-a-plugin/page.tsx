import { Article, articleMetadata } from "@/components/docs/article";

// Keep existing bookmarks and fragment links usable on static hosts.
export const metadata = articleMetadata("build-a-plugin");

export default function Guide() {
  return <Article slug="build-a-plugin" />;
}
