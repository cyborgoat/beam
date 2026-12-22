// Return display ranges in UTF-16 offsets. Only a complete title match earns
// highlighting. Path, keyword and alias hits can still rank without any marks.
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const fold = (s: string) => s.normalize("NFC").toLowerCase();

export function titleMatches(title: string, query: string) {
  if (!query || query.length > 256) return [];
  const parts = Array.from(graphemes.segment(title));
  const chars = parts.map(p => fold(p.segment));
  const term = Array.from(graphemes.segment(query), p => fold(p.segment));
  const starts = parts.flatMap(({ segment }, i) => {
    const prev = parts[i-1]?.segment ?? "";
    return /[\p{L}\p{N}]/u.test(segment) && (!/[\p{L}\p{N}]/u.test(prev) ||
      (/\p{Ll}/u.test(prev) && /\p{Lu}/u.test(segment))) ? [i] : [];
  });
  let hit: number[] = [];
  const start = chars.findIndex((c,i) => c === term[0] && term.every((t,j) => chars[i+j] === t));
  if (start >= 0) hit = term.map((_,i) => start+i);
  else if (term.length > 1 && starts.map(i => chars[i]).join("") === term.join("")) hit = starts;
  else if (term.length >= 3) {
    for (const pos of starts) {
      if (chars[pos] !== term[0]) continue;
      hit = [pos];
      for (const t of term.slice(1)) {
        const prev = hit[hit.length-1];
        const next = chars.indexOf(t, prev+1);
        if (next < 0 || next-prev > 3) break;
        hit.push(next);
      }
      if (hit.length === term.length) break;
    }
  }
  if (hit.length !== term.length) return [];
  const ranges: { start: number; end: number }[] = [];
  for (const i of hit) {
    const { index, segment } = parts[i];
    const last = ranges.at(-1);
    if (last?.end === index) last.end += segment.length;
    else ranges.push({ start: index, end: index + segment.length });
  }
  return ranges;
}
