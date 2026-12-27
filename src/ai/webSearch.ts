import type { PageSnapshot, Result } from "../../packages/ai-chat/src/agent";

export type SearchHit = { url: string; title: string; snippet: string; date?: string };
type Search = (query: string) => Promise<SearchHit[]>;
type Read = (url: string) => Promise<PageSnapshot>;

export const searchTools = [
  { type: "function", function: {
    name: "web_search",
    description: "Search the public web for current facts. Use a concise query without private context, file contents or identifiers. Cite the returned source numbers as [1], [2] in your answer.",
    parameters: { type: "object", properties: { query: { type: "string", maxLength: 400 } },
      required: ["query"], additionalProperties: false },
  } },
  { type: "function", function: {
    name: "read_search_result",
    description: "Read a top result from this turn's web_search for more evidence. Only use a returned source number marked readable. Maximum three pages.",
    parameters: { type: "object", properties: { source: { type: "integer", minimum: 1 } },
      required: ["source"], additionalProperties: false },
  } },
];

function failed(summary: string): Result {
  return { error: summary, summary };
}

// Only known, query-free errors may reach the model or saved tool activity.
const searchErrors = new Set([
  "Check the search API key and access permissions.",
  "Search rate limit reached. Try again later.",
  "Could not reach the search provider.",
  "Search provider unavailable.",
  "Save the search API key again.",
  "The provider returned an invalid search response.",
  "Web search settings changed. Try again.",
  "Request timed out",
]);
export function searchFailure(reason: unknown) {
  return failed(typeof reason === "string" && searchErrors.has(reason) ? reason : "Web search unavailable.");
}

// Lives only as long as one broker channel. The model cannot supply a URL
// or refer to an earlier turn's search results.
export class SearchTurn {
  private queries = new Set<string>();
  private results: { url: string; label: string; readable: boolean }[] = [];
  private reads = new Set<number>();

  private readonly search: Search;
  private readonly read: Read;
  constructor(search: Search, read: Read) {
    this.search = search;
    this.read = read;
  }

  async execute(name: string, args: Record<string, unknown>): Promise<Result> {
    if (!args || Object.keys(args).length !== 1) return failed("Invalid web search arguments.");
    if (name === "web_search") {
      const query = typeof args.query === "string" && args.query.trim();
      if (!query || query.length > 400 || /\b(?:beam_ref_\d+|user-\d+\/\d+\/\d+)\b/i.test(query))
        return failed("Use a short public search query without private identifiers.");
      if (this.queries.size >= 3) return failed("Search limit reached.");
      if (this.queries.has(query.toLowerCase())) return failed("Already searched. Use the previous results.");
      this.queries.add(query.toLowerCase());
      const hits = await this.search(query);
      const sources: NonNullable<Result["sources"]> = [];
      const value = hits.map(({ title, url, snippet, date }, rank) => {
        let index = this.results.findIndex(item => item.url === url);
        if (index < 0) {
          index = this.results.push({ label: title, url, readable: rank < 3 }) - 1;
          sources.push({ label: title, url });
        }
        const hit = this.results[index];
        hit.readable ||= rank < 3;
        return { source: index + 1, title, url, snippet, date, readable: hit.readable && !this.reads.has(index) };
      });
      return { summary: hits.length ? (hits.length === 1 ? "1 result" : hits.length + " results") : "No results", value, sources };
    }
    const index = typeof args.source === "number" && Number.isSafeInteger(args.source) ? args.source - 1 : -1;
    const hit = this.results[index];
    if (name !== "read_search_result" || !hit?.readable) return failed("Choose a top result from this search.");
    if (this.reads.size >= 3 || this.reads.has(index)) return failed("No additional page reads available.");
    this.reads.add(index);
    const page = await this.read(hit.url);
    if (page.error || !page.text) return failed("Page unavailable. Use the search snippet.");
    return { summary: hit.label, value: { source: index + 1, title: page.title, url: hit.url,
      text: page.text.slice(0, 16000), truncated: page.truncated || page.text.length > 16000 } };
  }
}
