import { parse, postprocess, preprocess } from "micromark";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";
import { decodeString } from "micromark-util-decode-string";
import { normalizeIdentifier } from "micromark-util-normalize-identifier";

const parts = (path: string) => path.split(/[\\/]/).filter(Boolean);
const escapePart = (part: string) => encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29");

function destination(raw: string, from: string[], to: string[]) {
  const source = decodeString(raw);
  const [path] = source.split(/[?#]/, 1);
  let local: string;
  try { local = decodeURIComponent(path); } catch { return raw; }
  if (!local || /^(?:[\\/]|[a-z][a-z0-9+.-]*:)/i.test(local)) return raw;
  // A ../ above the workspace remains relative. No access to either the
  // workspace root or the referenced file is needed to compute the route.
  const target = [...from];
  for (const part of parts(local)) {
    if (part === ".") continue;
    if (part === ".." && target.length && target.at(-1) !== "..") target.pop();
    else target.push(part);
  }
  let common = 0;
  while (common < to.length && common < target.length - 1 && to[common] === target[common]) common++;
  return "../".repeat(to.length - common) + target.slice(common).map(escapePart).join("/") + source.slice(path.length);
}

type Span = { start: number; end: number };
type Resource = { type: string; id?: string; labelEnd?: number; url?: Span; title?: string; end: number };

/** Keep local image targets when moving Markdown between workspace folders.
 * Only destination spans are edited. Code, math and ordinary links are preserved. */
export function rebaseMarkdownImages(body: string, fromFolder: string, toFolder: string): string {
  if (fromFolder === toFolder || !body.includes("![")) return body;
  const from = parts(fromFolder);
  const to = parts(toFolder);
  const parser = parse({ extensions: [gfm(), math()] });
  const events = postprocess(parser.document().write(preprocess()(body, "utf8", true)));
  const stack: Resource[] = [];
  const images: Resource[] = [];
  const links = new Set<string>();
  const definitions = new Map<string, Resource>();
  for (const [kind, token] of events) {
    const { type, start: { offset: start }, end: { offset: end } } = token;
    if (type === "image" || type === "link" || type === "definition") {
      if (kind === "enter") stack.push({ type, end });
      else {
        const item = stack.pop()!;
        if (type === "image") images.push(item);
        else if (type === "link" && !item.url && item.id) links.add(item.id);
        else if (type === "definition" && item.id && !definitions.has(item.id)) definitions.set(item.id, item);
      }
      continue;
    }
    const item = stack.at(-1);
    if (!item || kind !== "enter") continue;
    if (type === "label") item.labelEnd = end;
    if (type === "labelText" || type === "referenceString" || type === "definitionLabelString")
      item.id = normalizeIdentifier(body.slice(start, end));
    if (type === "resourceDestinationString" || type === "definitionDestinationString") item.url = { start, end };
    if (type === "definitionTitle") item.title = body.slice(start, end);
  }
  const edits = new Map<number, { end: number; text: string }>();
  for (const image of images) {
    const definition = !image.url && image.id ? definitions.get(image.id) : undefined;
    const url = image.url ?? definition?.url;
    if (!url) continue;
    const raw = body.slice(url.start, url.end);
    const next = destination(raw, from, to);
    if (next === raw) continue;
    // If a definition is shared with an ordinary hyperlink, make only the
    // image inline so the original link and definition stay byte-identical.
    if (definition && links.has(image.id!)) {
      const title = definition.title ? " " + definition.title : "";
      edits.set(image.labelEnd!, { end: image.end, text: "(" + next + title + ")" });
    } else edits.set(url.start, { end: url.end, text: next });
  }
  let result = "";
  let offset = 0;
  for (const [start, { end, text }] of [...edits].sort(([a], [b]) => a - b)) {
    result += body.slice(offset, start) + text;
    offset = end;
  }
  return result + body.slice(offset);
}
