import { Article, articleMetadata } from "@/components/docs/article";

// Keep existing bookmarks and fragment links usable on static hosts.
export const metadata = articleMetadata("file-search");

export default function Guide() {
  return <Article slug="file-search" />;
}
