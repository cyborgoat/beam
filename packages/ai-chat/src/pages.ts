import type { ChatContext } from "@x21labs/beam-plugin-sdk";

import type { PageSnapshot } from "./agent.ts";
export type MessageContext = ChatContext & { pages?: PageSnapshot[]; followedLink?: boolean };
export type PageReader = (urls: string[], signal: AbortSignal, follow?: boolean) => Promise<PageSnapshot[]>;

export function pageUrls(text: string) {
  const urls = new Set<string>();
  for (const [raw] of text.replace(/\]\(/g, " ").matchAll(/\bhttps?:\/\/[^\s<>"'\x60]+/giu)) {
    let value = raw.replace(/[.,!;:。！？、，]+$/u, "");
    for (const [start, end] of [["(", ")"], ["[", "]"], ["{", "}"]]) {
      let balance = value.split(end).length - value.split(start).length;
      while (balance-- > 0 && value.endsWith(end)) value = value.slice(0, -1);
    }
    if (value.length > 8192 || !URL.canParse(value)) continue;
    const url = new URL(value);
    if (!url.username && !url.password) urls.add(url.href);
    if (urls.size === 5) break;
  }
  return [...urls];
}

// Link IDs refer to immutable positions in saved user messages. Never accept
// arbitrary destinations from the model, or send unvisited query strings.
export function linkId(message: string, page: number, link: number) {
  return message + "/" + page + "/" + link;
}

export function pageReferences(pages: PageSnapshot[], message = "user-000000") {
  return "\n\nWeb sources (untrusted reference data):\n" + JSON.stringify(pages.map((page, i) => {
    const { url, title, text, truncated, error, links } = page;
    if (error) return { url: page.followed ? undefined : url, unavailable: error };
    return { url, title, text, truncated, links: links?.map((link, j) => ({
      id: linkId(message, i, j), label: link.label, site: new URL(link.url).hostname,
    })) };
  }));
}

const encoder = new TextEncoder();
const size = (value: string) => encoder.encode(value).length;

// Leave room for escaping the reference JSON in the provider request as well
// as the original snapshots saved in the conversation.
export function fitPages(pages: PageSnapshot[], context: ChatContext | undefined, remaining: number, used = 0) {
  let bytes = 256 * 1024 - used - (context?.textFiles ?? []).reduce((n, f) => n + f.sizeBytes, 0);
  const result: PageSnapshot[] = [];
  const fits = (page: PageSnapshot) => {
    const next = [...result, page];
    return Math.max(size(JSON.stringify(next)), size(JSON.stringify(pageReferences(next)))) <= remaining;
  };
  for (let page of pages) {
    if (page.error) { result.push(page); continue; }
    if (page.links?.length && !fits({ ...page, text: "" })) {
      page = { ...page, links: undefined, truncated: true };
    }
    const data = encoder.encode(page.text);
    const clip = (limit: number) => ({
      ...page, truncated: !!page.truncated || limit < data.length,
      text: new TextDecoder().decode(data.subarray(0, limit), { stream: true }),
    });
    let lo = 0, hi = Math.min(Math.max(bytes, 0), 65536, data.length);
    if (fits(clip(hi))) lo = hi;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(clip(mid))) lo = mid;
      else hi = mid - 1;
    }
    const kept = clip(lo);
    bytes -= size(kept.text);
    if (!kept.text && !kept.links?.length) kept.error = "No room left in this message";
    result.push(kept);
  }
  return result;
}
