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
