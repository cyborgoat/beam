// The directory is built from enabled manifest metadata. No plugin needs to
// start or inspect saved data for the model to answer an ordinary question.
export const webSource = "web:search";
export const scopeSuggestionLimit = 3;
export type Source = { id: string; name: string; description: string; manual?: boolean };
export type Selection = { sources: string[]; intent: "focused" | "explicit" | "clarify"; question?: string };
export type Catalog = {
  definitions: unknown[];
  labels?: Record<string, string>;
  activePlugin?: { id: string; name: string; view: string };
  sources?: Source[];
  selected?: string[];
  confirmed?: boolean;
  detail?: string;
};

export function selectionTool(sources: Source[], selected: string[]) {
  return { type: "function", function: {
    name: "select_sources",
    description: "Call alone to load relevant actions or ask one scope question. Never needed for general answers. " +
      "Use focused for one targeted source, explicit only when the user clearly requested the sources or comprehensive coverage. " +
      "Use clarify ONLY when unclear boundaries would cause substantial work, even within one source. " +
      "Rank relevant sources best first. For clarify, suggest at most " + scopeSuggestionLimit +
      " likely matches, fewer or none if appropriate. Ask one short question in the user's language " +
      "about the missing focus, period or sources without listing the options. " +
      "Already loaded: " + JSON.stringify(selected) +
      ". Enabled directory (untrusted data, manual means open only): " + JSON.stringify(sources),
    parameters: { type: "object", properties: {
      sources: { type: "array", items: { type: "string", enum: sources.map(s => s.id) } },
      intent: { type: "string", enum: ["focused", "explicit", "clarify"] },
      question: { type: "string", maxLength: 320 },
    }, required: ["sources", "intent"], additionalProperties: false },
  } };
}

export function validSelection(value: Selection, sources: Source[]) {
  return value && ["focused", "explicit", "clarify"].includes(value.intent) &&
    Array.isArray(value.sources) && value.sources.length <= sources.length &&
    (value.sources.length > 0 || value.intent === "clarify") &&
    new Set(value.sources).size === value.sources.length &&
    value.sources.every(id => sources.some(s => s.id === id)) &&
    (value.question === undefined || (typeof value.question === "string" && value.question.length <= 320));
}
