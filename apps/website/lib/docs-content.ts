import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString } from "mdast-util-to-string";
import { docPages, type DocPage, type SearchEntry } from "./documentation";
import { repository, site } from "./site";

// Only registered documents are read. Never use a request path as a filename.
export function readArticle(page: DocPage) {
  const source = readFileSync(resolve(process.cwd(), "../../docs", page.file), "utf8");
  const headings: { title: string; id: string; level: number; line: number }[] = [];
  const entries: SearchEntry[] = [];
  let entry = { page: page.group, title: page.title, href: page.path, text: page.description };
  entries.push(entry);
  const { children } = fromMarkdown(source);
  const introLine = children.find(node => node.type === "paragraph")?.position?.start.line;
  for (const node of children) {
    if (node.type === "heading") {
      if (node.depth === 1) continue;
      const title = toString(node);
      const id = title.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s+/g, "-");
      headings.push({ title, id, level: node.depth, line: node.position!.start.line });
      entry = { page: page.title, title, href: page.path + "#" + id, text: "" };
      entries.push(entry);
    } else {
      entry.text += " " + toString(node).replace(/\s+/g, " ");
    }
  }
  return { source, headings, entries, introLine };
}

export function docLink(href: string) {
  if (href.startsWith(site + "/")) return href.slice(site.length).replace(/^\/guides\//, "/docs/");
  if (/^(https?:|mailto:|#|\/)/.test(href)) return href;
  const [file, anchor] = href.split("#");
  const page = docPages.find(doc => doc.file === file);
  if (page) return page.path + (anchor ? "#" + anchor : "");
  const path = new URL(href, repository + "/docs/").pathname.slice(new URL(repository).pathname.length + 1);
  const kind = path !== "LICENSE" && !path.split("/").pop()?.includes(".") ? "tree" : "blob";
  return repository + "/" + kind + "/main/" + path + (anchor ? "#" + anchor : "");
}
