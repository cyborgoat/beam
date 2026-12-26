export type Change = "add" | "remove" | "same";
export type DiffRow = { kind: Change; value: string; counterpart?: string };

// Trim common edges before finding the longest common subsequence. Large,
// unrelated passages fall back to a replacement without quadratic allocation.
export function diffValues(before: string[], after: string[]): DiffRow[] {
  let start = 0, n = before.length, m = after.length;
  const result: DiffRow[] = [];
  while (start < n && start < m && before[start] === after[start])
    result.push({ kind: "same", value: before[start++] });
  while (n > start && m > start && before[n - 1] === after[m - 1]) { n--; m--; }
  const width = m - start + 1;
  const size = (n - start + 1) * width;
  const matches = size <= 100_000 ? new Uint16Array(size) : undefined;
  const at = (i: number, j: number) => (i - start) * width + j - start;
  if (matches) {
    for (let i = n - 1; i >= start; i--) {
      for (let j = m - 1; j >= start; j--) {
        matches[at(i, j)] = before[i] === after[j] ? 1 + matches[at(i + 1, j + 1)]
          : Math.max(matches[at(i + 1, j)], matches[at(i, j + 1)]);
      }
    }
  }
  let i = start, j = start;
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) {
      result.push({ kind: "same", value: before[i++] });
      j++;
    } else if (i < n && (j === m || !matches || matches[at(i + 1, j)] >= matches[at(i, j + 1)])) {
      result.push({ kind: "remove", value: before[i++] });
    } else {
      result.push({ kind: "add", value: after[j++] });
    }
  }
  for (; i < before.length; i++) result.push({ kind: "same", value: before[i] });
  return result;
}

const lines = (text: string) => text ? text.split(/\r?\n/) : [];

export function diffLines(before: string, after: string): DiffRow[] {
  const rows = diffValues(lines(before), lines(after));
  const result: DiffRow[] = [];
  // Pair replaced lines locally, keeping each side in its original order.
  for (let i = 0; i < rows.length;) {
    const start = i;
    while (rows[i]?.kind === "remove") i++;
    const middle = i;
    while (rows[i]?.kind === "add") i++;
    if (start === i) { result.push(rows[i++]); continue; }
    for (let a = start, b = middle; a < middle || b < i; a++, b++) {
      if (a < middle) result.push({ ...rows[a], counterpart: b < i ? rows[b].value : undefined });
      if (b < i) result.push({ ...rows[b], counterpart: a < middle ? rows[a].value : undefined });
    }
  }
  return result;
}

const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : undefined;
function words(value: string) {
  return segmenter ? Array.from(segmenter.segment(value), word => word.segment)
    : value.match(/[\p{L}\p{N}]+|\s+|./gu) ?? [];
}

// Word-level comparison is only needed for visible replacement lines.
export function fragments({ value, counterpart, kind }: DiffRow, full: boolean) {
  let start = 0;
  if (counterpart !== undefined) {
    while (start < value.length && value[start] === counterpart[start]) start++;
  }
  // Centre the preview around the edit, even in a single long paragraph.
  const offset = full ? 0 : Math.max(0, Math.min(start - 70, value.length - 260));
  const slice = (s: string) => full ? s : s.slice(offset, offset + 260);
  const shown = slice(value);
  const parts: { changed: boolean; text: string }[] = [];
  if (offset) parts.push({ changed: false, text: "…" });
  if (counterpart === undefined || shown.length + slice(counterpart).length > 8192) {
    parts.push({ changed: false, text: shown });
  } else {
    const current = words(shown), other = words(slice(counterpart));
    const diff = kind === "remove" ? diffValues(current, other) : diffValues(other, current);
    for (const token of diff) {
      if (token.kind !== kind && token.kind !== "same") continue;
      const changed = token.kind !== "same";
      const last = parts.at(-1);
      if (last && last.changed === changed) last.text += token.value;
      else parts.push({ changed, text: token.value });
    }
  }
  if (offset + shown.length < value.length) parts.push({ changed: false, text: "…" });
  return parts;
}

export function previewRows(rows: DiffRow[]) {
  const first = Math.max(0, rows.findIndex(row => row.kind !== "same"));
  const start = rows.length <= 7 ? 0 : Math.max(0, Math.min(first - 1, rows.length - 7));
  const preview = rows.slice(start, start + 7);
  return { preview, expandable: preview.length !== rows.length || preview.some(row => row.value.length > 260) };
}

// Avoid mounting a React subtree for every line of a large document.
// Preserve the entire text and the boundaries of unchanged passages.
export function expandedRows(rows: DiffRow[]) {
  if (rows.length <= 1000) return rows;
  const result: DiffRow[] = [];
  for (let i = 0; i < rows.length;) {
    const context = rows[i].kind === "same";
    const removed: string[] = [], kept: string[] = [];
    while (i < rows.length && (rows[i].kind === "same") === context) {
      const { kind, value } = rows[i++];
      (kind === "remove" ? removed : kept).push(value);
    }
    if (removed.length) result.push({ kind: "remove", value: removed.join("\n") });
    if (kept.length) result.push({ kind: context ? "same" : "add", value: kept.join("\n") });
  }
  return result;
}
