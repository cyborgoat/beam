// Dynamic commands are private to the owning plugin. The host reserves aliases
// and pins by ID, while the worker owns the payload and matching rules.
export interface SearchItem {
  id: string;
  name: string;
  alias: string;
  enabled: boolean;
  icon: string;
  data: string;
  version: number;
}

export type SearchAction =
  | { kind: "copy"; text: string; hide?: boolean }
  | { kind: "url"; url: string }
  | { kind: "prompt"; label: string };

export interface SearchResult {
  id: string;
  title: string;
  subtitle?: string;
  instant?: boolean;
  hideIcon?: boolean;
  label?: string;
  action?: SearchAction;
}

export interface SearchContext {
  query: string;
  /** Only supplied for a user-initiated prompt or pinned item. */
  itemId?: string;
  argument?: string;
  preferences: Readonly<Record<string, string>>;
  aliases: Readonly<Record<string, string>>;
  items: readonly SearchItem[];
  signal: AbortSignal;
}

export type SearchHandler = (context: SearchContext) => SearchResult[] | Promise<SearchResult[]>;

// A search instance never receives a command mount or an RPC channel.
export function registerSearch(handler: SearchHandler) {
  let controller: AbortController | undefined;
  let snapshot: Pick<SearchContext, "preferences" | "aliases" | "items">;
  globalThis.addEventListener("message", async ({ data }: MessageEvent) => {
    if (data?.type === "beam.search.init") {
      snapshot = data.snapshot;
      return;
    }
    if (data?.type !== "beam.search") return;
    controller?.abort();
    const { signal } = controller = new AbortController();
    const { sequence, query, itemId, argument } = data;
    if (!query && !itemId) return;
    try {
      const results = await handler({ ...snapshot, signal, query, itemId, argument });
      if (!signal.aborted) globalThis.postMessage({ type: "beam.results", sequence, results });
    } catch {
      if (!signal.aborted) globalThis.postMessage({ type: "beam.results", sequence, results: [] });
    }
  });
}
