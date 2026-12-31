import { inFence } from "./markdownIndent.ts";

export const blocks = [
  ...Array.from({ length: 6 }, (_, i) => ({ id: "h" + (i + 1), title: "Heading " + (i + 1), text: "#".repeat(i + 1) + " " })),
  { id: "bullet", title: "Bullet list", text: "- " },
  { id: "number", title: "Numbered list", text: "1. " },
  { id: "check", title: "Checklist", text: "- [ ] " },
  { id: "quote", title: "Blockquote", text: "> " },
  { id: "divider", title: "Divider", text: "---\n\n" },
  { id: "code", title: "Code block", text: "```\n\n```", caret: 4 },
  { id: "table", title: "Table", text: "|  |  |\n| --- | --- |\n|  |  |", caret: 2 },
  { id: "image", title: "Insert Image", text: "" },
];

export function completion(prefix: string, suffix: string) {
  const line = prefix.slice(prefix.lastIndexOf("\n") + 1);
  const slash = /^\/([\w ]*)$/.exec(line);
  const ref = /(!?)(?:\[\[|\[([^\[\]]*)\]\()([^\[\]()\n]*)$/.exec(line);
  if ((!slash && !ref) || inFence(prefix)) return;
  if (slash && !suffix.split("\n", 1)[0].trim())
    return { kind: "block" as const, raw: slash[0], query: slash[1], close: 0 };
  if (!ref || line[ref.index - 1] === "\\" || (line.slice(0, ref.index).match(/`/g)?.length ?? 0) % 2 ||
      /^(?:[a-z]+:|\/)/i.test(ref[3])) return;
  const closer = ref[2] === undefined ? "]]" : ")";
  return { kind: "link" as const, raw: ref[0], media: !!ref[1], label: ref[2], query: ref[3],
    close: suffix.startsWith(closer) ? closer.length : 0 };
}

export function relativeUrl(folder: string, path: string) {
  const from = folder.split(/[\\/]/).filter(Boolean);
  const to = path.split(/[\\/]/);
  while (from.length && from[0] === to[0]) { from.shift(); to.shift(); }
  // Explicit dot paths keep editors from treating a filename as a web domain.
  return [...(from.length ? from.map(() => "..") : ["."]), ...to].map(encodeURIComponent).join("/").replaceAll("(", "%28").replaceAll(")", "%29");
}

export type Reference = { path: string; name: string; modified: number; image: boolean; id?: string };
export function matchingFiles(files: Reference[], folder: string, query: string, media: boolean) {
  const q = query.toLowerCase().trim();
  const rank = (file: Reference) => {
    const name = file.name.toLowerCase();
    const nearby = file.path.slice(0, -file.name.length) === (folder ? folder.replaceAll("\\", "/") + "/" : "");
    return (name === q ? 0 : name.startsWith(q) ? 2 : name.includes(q) ? 4 : 6) + Number(!nearby);
  };
  return files.filter(file => (!media || file.image || /\.(?:mp3|wav|m4a|flac|ogg|aac|opus|mp4|mov|webm|mkv|avi|m4v|pdf)$/i.test(file.name))
    && file.path.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b) || b.modified - a.modified || a.name.localeCompare(b.name)).slice(0, 30);
}
