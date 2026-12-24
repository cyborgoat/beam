import type { SemanticColor } from "./schema.js";

export interface ReviewField {
  label: string;
  value: string;
  /** Include the saved value for an edit. An empty value means cleared. */
  previous?: string;
  color?: SemanticColor;
}

export type ReviewSection = { title?: string } & (
  | { kind: "fields"; fields: ReviewField[] }
  | { kind: "text"; value: string; previous?: string }
  | { kind: "list"; items: { label: string; checked?: boolean }[] }
  | { kind: "tags"; values: string[]; previous?: string[] }
);

/** Local, read-only presentation for a proposed change. Never controls approval or execution. */
export interface ToolReview {
  title: string;
  action: string;
  summary?: string[];
  sections?: ReviewSection[];
  warnings?: string[];
}

export function reviewField(label: string, value: string, previous?: string, color?: SemanticColor): ReviewField {
  return { label, value, previous, color };
}

function detailLines(section: ReviewSection): string[] {
  const pair = (value: string, previous?: string) =>
    (previous === undefined ? "" : (previous || "None") + " → ") + (value || "None");
  switch (section.kind) {
    case "fields": return section.fields.map(f => f.label + " · " + pair(f.value, f.previous));
    case "tags": return [pair(section.values.join(", "), section.previous?.join(", "))];
    case "list": return section.items.map(item =>
      (item.checked === undefined ? "• " : item.checked ? "☑ " : "☐ ") + item.label);
    case "text": return section.previous === undefined ? [section.value || "Empty"] :
      ["Before", section.previous || "Empty", "After", section.value || "Empty"];
  }
}

/** Omit unchanged values and generate the same information for text-only hosts. */
export function toolReview(input: ToolReview): { review: ToolReview; detail: string } {
  const sections: ReviewSection[] = [];
  for (const section of input.sections ?? []) {
    switch (section.kind) {
      case "fields": {
        const fields = section.fields.filter(f => f.previous !== f.value);
        if (fields.length) sections.push({ ...section, fields });
        break;
      }
      case "text":
        if (section.previous !== section.value) sections.push(section);
        break;
      case "tags":
        if (section.previous?.length !== section.values.length ||
          section.values.some((tag, i) => tag !== section.previous?.[i])) sections.push(section);
        break;
      case "list":
        if (section.items.length) sections.push(section);
    }
  }
  const review = { ...input, sections };
  const detail = [
    ...(input.summary ?? []), ...(input.warnings ?? []),
    ...sections.flatMap(section => [section.title, ...detailLines(section)]),
  ].filter(Boolean).join("\n");
  return { review, detail: detail || input.title };
}
