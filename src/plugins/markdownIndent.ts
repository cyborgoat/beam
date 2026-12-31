// Textarea offsets count UTF-16 code units. Keep both ends of a selection
// attached to the original text, including when it ends at the next line.
export function markdownIndent(value: string, start: number, end: number, outdent: boolean) {
  if (start === end && !outdent) {
    return { from: start, to: end, text: "\t", start: start + 1, end: end + 1 };
  }
  const from = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const newline = value.indexOf("\n", last);
  const to = newline < 0 ? value.length : newline;
  const lines = value.slice(from, to).split("\n");
  let offset = from;
  let nextStart = start;
  let nextEnd = end;
  const text = lines.map(line => {
    const removed = outdent ? line.match(/^(?:\t| {1,4})/)?.[0].length ?? 0 : 0;
    const delta = (position: number) => position < offset ? 0
      : outdent ? -Math.min(removed, position - offset) : 1;
    nextStart += delta(start);
    nextEnd += delta(end);
    offset += line.length + 1;
    return outdent ? line.slice(removed) : "\t" + line;
  }).join("\n");
  if (text === value.slice(from, to)) return;
  return { from, to, text, start: nextStart, end: nextEnd };
}

export function indentBody(field: HTMLTextAreaElement, outdent: boolean) {
  const edit = markdownIndent(field.value, field.selectionStart, field.selectionEnd, outdent);
  if (edit) editBody(field, edit);
}

export function editBody(field: HTMLTextAreaElement, edit: NonNullable<ReturnType<typeof markdownIndent>>) {
  const direction = field.selectionDirection;
  field.focus({ preventScroll: true });
  field.setSelectionRange(edit.from, edit.to);
  // A native edit participates in the webview's undo stack and fires onChange.
  if (!document.execCommand(edit.text ? "insertText" : "delete", false, edit.text)) {
    field.setRangeText(edit.text, edit.from, edit.to, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  field.setSelectionRange(edit.start, edit.end, direction);
}

export function inFence(prefix: string) {
  let fence = "";
  for (const match of prefix.matchAll(/^ {0,3}(`{3,}|~{3,})(.*)$/gm)) {
    if (!fence) fence = match[1];
    else if (match[1].startsWith(fence) && !match[2].trim()) fence = "";
  }
  return !!fence;
}

// A marker chain such as "- - child" represents an empty parent and its
// child. Plain extra spaces alone would collapse on a Markdown round trip.
const marker = /^([ \t]*)((?:(?:[-+*]|\d+[.)]) )+)(?:\[([xX ])\] )?/;
export function listEdit(value: string, caret: number, key: string, shift: boolean) {
  const prefix = value.slice(0, caret);
  const from = prefix.lastIndexOf("\n") + 1;
  const line = value.slice(from).split("\n", 1)[0];
  const match = marker.exec(line);
  if (!match || caret < from + match[0].length || inFence(prefix)) return;
  const [, indent, chain, check] = match;
  const bullet = chain.trimEnd().split(" ").at(-1)!;
  const parents = chain.slice(0, -bullet.length - 1);
  const item = (n: number) => (/^\d/.test(bullet) ? n + bullet.slice(-1) : bullet) + " ";
  const replace = (from: number, to: number, text: string, start = from + text.length) =>
    ({from, to, text, start, end: start});
  const before = prefix.slice(0, Math.max(0, from - 1));
  const previous = marker.exec(before.slice(before.lastIndexOf("\n") + 1));
  const sibling = previous && previous[1] === indent && !parents;
  if (key === "Enter" && (shift || line.slice(match[0].length).trim())) {
    const continuation = shift ? " ".repeat(bullet.length + 1) : item(parseInt(bullet) + 1) + (check ? "[ ] " : "");
    return replace(caret, caret, (shift ? "  " : "") + "\n" + indent + " ".repeat(parents.length) + continuation);
  }
  const to = from + indent.length + chain.length;
  if (key === "Tab" && !shift) {
    const lead = sibling ? " ".repeat(previous[2].length) : chain;
    const next = indent + lead + item(1);
    return replace(from, to, next, caret + next.length - indent.length - chain.length);
  }
  if (key !== "Enter" && !(key === "Tab" && shift)) return;
  if (parents) return replace(from + indent.length, to, parents, caret - bullet.length - 1);
  if (!indent) return key === "Enter" ? replace(from, from + match[0].length, "") : undefined;
  const remove = previous && previous[1].length < indent.length ? indent.length - previous[1].length :
    indent.endsWith("\t") ? 1 : Math.min(bullet.length + 1, indent.length);
  return replace(from, from + remove, "", caret - remove);
}
