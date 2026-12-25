/** The handler receives JSON-encoded RegisteredCommandInput in ctx.argument. */
export interface RegisteredCommands {
  commandId: string;
  initial?: SearchItem[];
  /** Optional toggle preference keys. Omitted switches are on. */
  matchNames?: string;
  matchKeywords?: string;
  fuzzy?: string;
  showSubtitle?: string;
  showIcons?: string;
  prompt?: string;
  inlineArguments?: string;
}

export interface RegisteredCommandInput {
  id: string;
  data: string;
  argument: string | null;
}

/** Beam indexes the metadata locally. Only the owning plugin interprets data. */
export interface SearchItem {
  id: string;
  name: string;
  alias: string;
  enabled: boolean;
  icon: string;
  data: string;
  version: number;
  subtitle?: string;
  keywords?: string[];
  acceptsArgument?: boolean;
  /** Require input before activation. Also enables inline alias arguments. */
  argumentPrompt?: string | null;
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
  /** Only supplied for a user-initiated prompt. */
  itemId?: string;
  argument?: string;
  preferences: Readonly<Record<string, string>>;
  aliases: Readonly<Record<string, string>>;
  signal: AbortSignal;
}

export type SearchHandler = (context: SearchContext) => SearchResult[] | Promise<SearchResult[]>;

// A search instance never receives a command mount or an RPC channel.
export function registerSearch(handler: SearchHandler) {
  let controller: AbortController | undefined;
  let snapshot: Pick<SearchContext, "preferences" | "aliases">;
  globalThis.addEventListener("message", async ({ data }: MessageEvent) => {
    if (data?.type === "beam.search.init") {
      snapshot = data.snapshot;
      return;
    }
    if (data?.type !== "beam.search") return;
    controller?.abort();
    const { signal } = controller = new AbortController();
    const { sequence, query, itemId, argument } = data;
    if (!query) return;
    try {
      const results = await handler({ ...snapshot, signal, query, itemId, argument });
      if (!signal.aborted) globalThis.postMessage({ type: "beam.results", sequence, results });
    } catch {
      if (!signal.aborted) globalThis.postMessage({ type: "beam.results", sequence, results: [] });
    }
  });
}
