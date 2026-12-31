import { imageExtensions, isImage } from "../imageFiles.ts";
import { t } from "../i18n.ts";
import type { ChatContext, ChatImage, ChatMention, ChatTextFile } from "@beam/plugin-sdk";
import type { MentionOption } from "./broker";

export type ChatDraft = ChatContext & { text: string };
export type Drafts = Map<string, ChatDraft>;

export function mentionQuery(text: string, caret: number) {
  const match = text.slice(0, caret).match(/(?:^|\s)@([^\s@]*(?: [^\s@]+)* ?)$/u);
  return match ? { start: caret - match[1].length - 1, end: caret, query: match[1] } : undefined;
}

// Keep offsets anchored to text as edits are made before or after each token.
// Editing inside a mention turns it back into ordinary editable text.
export function changeText(draft: ChatDraft, text: string): ChatDraft {
  if (!draft.mentions?.length) return { ...draft, text };
  const before = draft.text;
  let start = 0, end = before.length;
  while (start < before.length && before[start] === text[start]) start++;
  const delta = text.length - before.length;
  while (end > start && end + delta > start && before[end - 1] === text[end + delta - 1]) end--;
  const mentions = draft.mentions.flatMap(m => {
    if (m.end <= start) return [m];
    if (m.start >= end) return [{ ...m, start: m.start + delta, end: m.end + delta }];
    return [];
  });
  return { ...draft, text, mentions };
}

export function insertMention(draft: ChatDraft, range: { start: number; end: number }, option: MentionOption) {
  const { pluginId, tool, title } = option;
  const token = (option.item?.kind === "folder" ? "@📁 " : "@") + (option.item?.title ?? title);
  const start = range.start;
  const end = start + token.length;
  const tail = draft.text.slice(range.end);
  const next = changeText(draft, draft.text.slice(0, start) + token + (tail.startsWith(" ") ? tail : " " + tail));
  next.mentions = [...(next.mentions ?? []), { start, end, pluginId, tool, ...(option.item && { item: option.item }) }].sort((a, b) => a.start - b.start);
  return { draft: next, caret: end + 1 };
}

export function unavailable(mentions: ChatMention[] | undefined, options: MentionOption[]) {
  return mentions?.find(m => !options.some(o => o.pluginId === m.pluginId && o.tool === m.tool && o.item?.id === m.item?.id && o.item?.title === m.item?.title && o.item?.kind === m.item?.kind));
}

const usageKey = (o: Pick<ChatMention, "pluginId" | "tool">) => "mention:" + o.pluginId + ":" + (o.tool ?? "");
export function recordUsage(mentions: ChatMention[]) {
  for (const m of mentions) {
    try { localStorage.setItem("mention:recent-use:" + m.pluginId, String(Date.now())); } catch { /* Optional */ }
    if (m.item) continue;
    const key = usageKey(m);
    try { localStorage.setItem(key, String(Math.min(999, Number(localStorage.getItem(key)) + 1))); }
    catch { /* Storage is optional. */ }
  }
}

export function searchOptions(options: MentionOption[], query: string, activePlugin?: string) {
  const needle = query.trim().toLowerCase();
  const rank = (o: MentionOption) => {
    const labels = [o.title, ...o.aliases].map(s => s.toLowerCase());
    const relevance = !needle ? Number(!!o.item) : labels.includes(needle) ? 3 :
      labels.some(s => s.startsWith(needle)) ? 2 : labels.some(s => s.includes(needle)) ? 1 : 0;
    let usage = 0;
    try { usage = Number(globalThis.localStorage?.getItem(usageKey(o))) || 0; } catch { /* Optional */ }
    if (!needle && !o.tool && !o.item) {
      try { return Number(globalThis.localStorage?.getItem("mention:recent-use:" + o.pluginId)) || usage; } catch { return usage; }
    }
    return relevance * 10000 + Number(o.pluginId === activePlugin) * 1000 + usage;
  };
  const terms = query.trim().toLowerCase().split(/\s+/);
  // Also match older plugins that only publish MCP identifiers.
  return options.filter(option => {
    const action = option.tool?.replace(/[_-]/g, " ") ?? "";
    const synonyms = action.startsWith("create ") ? "add new" : action.startsWith("search ") ? "list find" : "";
    const words = [option.pluginId, option.plugin, option.title, action, synonyms, ...option.aliases].join(" ").toLowerCase();
    return terms.every(term => words.includes(term));
  }).map(option => ({ option, rank: rank(option) })).sort((a,b) => b.rank - a.rank).map(row => row.option);
}

const extensions = "txt text md markdown mdx csv tsv json jsonc jsonl ndjson log yaml yml toml xml html htm css scss less js jsx mjs cjs ts tsx mts cts vue svelte py pyi rb rs go c h cpp cxx cc hpp cs java kt kts swift m mm php sh zsh bash fish ps1 bat cmd sql lua r dart ex exs erl scala clj zig hs pl groovy ini cfg conf properties rst tex diff patch graphql proto ipynb".split(" ");
export const fileAccept = [...imageExtensions, ...extensions].map(ext => "." + ext).join(",");
const maxBytes = 256 * 1024;

// Validate the whole selection first. A failed batch leaves the original draft intact.
export async function readAttachments(
  files: File[], { images = [], textFiles = [] }: ChatContext,
  prepare: (file: File) => Promise<Omit<ChatImage, "name">>,
) {
  if (files.length + images.length + textFiles.length > 5) throw Error(t("Attach up to five files per message."));
  const pictures = files.filter(isImage);
  for (const file of pictures) {
    if (file.size > 16 * 1024 * 1024) throw Error(t("Each image must be 16 MiB or smaller."));
  }
  const addedText = await readTextFiles(files.filter(file => !isImage(file)), textFiles);
  const addedImages: ChatImage[] = [];
  for (const file of pictures) {
    const name = file.name.split(/[\\/]/).pop()?.slice(0, 255) || t("Image");
    addedImages.push({ name, ...await prepare(file) });
  }
  return { textFiles: addedText, images: addedImages };
}

export async function readTextFiles(files: File[], existing: ChatTextFile[]) {
  if (existing.length + files.length > 5) throw Error(t("Attach up to five files per message."));
  const size = [...existing.map(f => f.sizeBytes), ...files.map(f => f.size)].reduce((a, b) => a + b, 0);
  if (size > maxBytes) throw Error(t("Text attachments must total 256 KiB or less."));
  return Promise.all(files.map(async file => {
    const name = file.name.split(/[\\/]/).pop()!;
    if (!extensions.includes(name.split(".").pop()!.toLowerCase()) || !name.includes(".")) {
      throw Error(t("Choose a PNG, JPEG, WebP, GIF or supported text file."));
    }
    let text: string;
    try {
      const bytes = await file.arrayBuffer();
      if (bytes.byteLength !== file.size) throw Error();
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw Error(t("Cannot read “{0}” as UTF-8 text.", name));
    }
    if (/[\x00-\x08\x0e-\x1f\x7f]/.test(text)) throw Error("“" + name + "” contains binary data.");
    return { name, sizeBytes: file.size, text };
  }));
}
