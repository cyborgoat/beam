import type { MarkdownDocument, WorkspaceListing, MarkdownInput } from "./workspace.js";
import type { ToolReview } from "./review.js";

/** Internal MCP transport. A tool worker receives a private channel instead
 * of mounting a command. It can read scoped data and propose a change, but
 * only the reviewing host can commit the change. */
export type ToolField = {
  type: "string" | "boolean" | "array";
  description?: string;
  enum?: string[];
  items?: { type: "string" };
};
export type WorkspaceToolRead =
  | {kind:"search";query:string;refresh?:boolean}
  | {kind:"read_document";id:string}
  | {kind:"inspect_folder";workspace:string;folder:string};
export type WorkspaceToolResult<R extends WorkspaceToolRead> =
  R extends {kind:"search"} ? WorkspaceListing | null :
  R extends {kind:"read_document"} ? MarkdownDocument : {items:string[];revision:string};
export type WorkspaceEffect =
  | ({kind:"create_document";header:string} & MarkdownInput)
  | ({kind:"update_document";id:string;revision:string} & MarkdownInput)
  | {kind:"trash"; id:string;revision:string}
  | {kind:"create_folder";workspace:string;parent:string;name:string}
  | {kind:"folder";action:"move"|"trash";workspace:string;folder:string;parent:string;name:string;revision:string};

export interface ToolContext {
  get(key: string): Promise<string | null>;
  workspace<R extends WorkspaceToolRead>(request: R): Promise<WorkspaceToolResult<R>>;
  preferences: Record<string, string>;
}
export interface ToolResult {
  data: unknown;
  change?: { label: string; detail: string; review?: ToolReview; effect: Record<string, unknown> };
}
export interface ToolDefinition {
  /** Optional human-readable name and search terms for the chat mention picker. */
  title?: string;
  aliases?: string[];
  /** Optional working label. Use {count} for a batch of similar operations. */
  progress?: string;
  description: string;
  properties: Record<string, ToolField>;
  required?: string[];
  access: "search" | "private" | "write" | "destructive";
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
}

export function defineTool<T extends ToolDefinition>(tool: T): T {
  return tool;
}

export function checkArguments(
  tool: Pick<ToolDefinition, "properties" | "required">,
  args: unknown,
): asserts args is Record<string, unknown> {
  if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("Expected an object.");
  for (const name of tool.required ?? []) if (!Object.hasOwn(args, name)) throw Error("Missing " + name);
  for (const [name, v] of Object.entries(args)) {
    const field = Object.hasOwn(tool.properties, name) && tool.properties[name];
    if (
      !field ||
      (field.type === "array"
        ? !Array.isArray(v) || v.length > 100 || !v.every((x) => typeof x === "string")
        : typeof v !== field.type) ||
      (field.enum && !field.enum.includes(v))
    )
      throw Error("Invalid " + name);
  }
}

export type MentionItem = { id: string; title: string; detail?: string; kind?: "folder" };
export type MentionPageRequest = {
  view: "recent" | "items" | "folders" | "children" | "search";
  query: string;
  parentId?: string;
  cursor?: string;
  limit: number;
};
export type MentionPage = { items: MentionItem[]; nextCursor?: string };
/** Optional read-only navigation. Also provide mentionItems to verify selected IDs. */
export interface MentionBrowser {
  folders?: boolean;
  page(request: MentionPageRequest, ctx: ToolContext): Promise<MentionPage> | MentionPage;
}

/** Slice an already filtered and consistently ordered collection. */
export function mentionPage(items: MentionItem[], { cursor, limit }: MentionPageRequest): MentionPage {
  const start = Number(cursor ?? 0);
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isInteger(limit) || limit < 1 || limit > 7)
    throw Error("Invalid reference page");
  return { items: items.slice(start, start + limit), nextCursor: start + limit < items.length ? String(start + limit) : undefined };
}

export type MentionItems = (request: { query: string; ids?: string[] }, ctx: ToolContext) =>
  Promise<MentionItem[]> | MentionItem[];

export type TransferRow = {
  id: string;
  values: Record<string, string>;
  /** Held by the reviewer until selected. Never sent for destination preview. */
  privateValues?: Record<string, string>;
  warning?: string;
  disabled?: boolean;
  unchecked?: boolean;
};
export type TransferField = {
  key: string;
  label: string;
  type: "text" | "textarea" | "datetime-local" | "select";
  options?: { value: string; label: string }[];
};
export type TransferRequest =
  | { phase: "scan"; cursor?: string }
  | { phase: "preview" | "create" | "remove"; rows: TransferRow[] };
export type TransferResult =
  | { rows: TransferRow[]; nextCursor?: string; fields?: TransferField[]; skipped?: number }
  | { after: string; affectedIds: string[] };
/** Operates on the host's immutable snapshot. Only the host can commit an approved change. */
export type TransferHandler = (request: TransferRequest, before: string | null) => TransferResult | Promise<TransferResult>;

export function registerTools(tools: Record<string, ToolDefinition>, mentionItems?: MentionItems, transfer?: TransferHandler, browser?: MentionBrowser) {
  let active: MessagePort | undefined;
  if (typeof globalThis.addEventListener !== "function") return () => {};
  globalThis.addEventListener("message", (event: MessageEvent) => {
    if (event.data?.type !== "beam.mcp" || !event.ports?.length) return;
    const port = event.ports[0];
    active = port;
    let seq = 0;
    const pending = new Map<number, { resolve: (value: unknown) => void; reject: (e: Error) => void }>();
    const read = (request: unknown) =>
      new Promise<unknown>((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        port.postMessage({ read: request, seq: id });
      });
    const ctx: ToolContext = {
      get: (key) => read({ kind: "get", key }) as Promise<string | null>,
      workspace: <R extends WorkspaceToolRead>(request:R) => read(request) as Promise<WorkspaceToolResult<R>>,
      preferences: event.data.preferences ?? {},
    };
    port.onmessage = async ({ data }) => {
      if (data.seq) {
        const cb = pending.get(data.seq);
        pending.delete(data.seq);
        if (data.error) cb?.reject(Error(data.error));
        else cb?.resolve(data.value);
        return;
      }
      const { id, method, params } = data;
      const fail = (code: number, message: string) =>
        port.postMessage({ jsonrpc: "2.0", id, error: { code, message } });
      const done = (result: object) =>
        port.postMessage({ jsonrpc: "2.0", id, result: { resultType: "complete", ...result } });
      const version = "2026-07-28";
      if (data.jsonrpc !== "2.0" || params?._meta?.["io.modelcontextprotocol/protocolVersion"] !== version)
        return fail(-32600, "Unsupported request");
      if (method === "server/discover")
        return done({
          _meta: {
            "io.modelcontextprotocol/serverInfo": { name: event.data.name, version: event.data.version },
          },
          supportedVersions: [version],
          capabilities: { tools: { listChanged: true }, ...(transfer && { transfer: true }), ...(mentionItems && { mentionItems: true }),
            ...(mentionItems && browser && { mentionBrowser: { folders: !!browser.folders } }) },
        });
      if (method === "beam/transfer" && transfer) {
        try {
          return done({ transfer: await transfer(params.request, params.before) });
        } catch {
          return done({ isError: true });
        }
      }
      if (method === "beam/mentionItems" && mentionItems) {
        try {
          if (browser && params.page) return done(await browser.page(params.page, ctx));
          const items = await mentionItems({ query: params.query, ids: params.ids }, ctx);
          return done({ items });
        } catch {
          return fail(-32603, "Items unavailable");
        }
      }
      if (method === "tools/list")
        return done({
          tools: Object.entries(tools).map(([name, t]) => ({
            name,
            title: t.title,
            description: t.description,
            inputSchema: {
              type: "object",
              properties: t.properties,
              required: t.required ?? [],
              additionalProperties: false,
            },
            _meta: {
              "beam.x21labs.com/access": t.access,
              "beam.x21labs.com/progress": t.progress,
              "beam.x21labs.com/aliases": t.aliases,
            },
          })),
        });
      if (method !== "tools/call") return fail(-32601, "Unknown method");
      if (!Object.hasOwn(tools, params.name)) return fail(-32602, "Unknown tool");
      const tool = tools[params.name];
      try {
        checkArguments(tool, params.arguments);
        const result = await tool.execute(params.arguments, ctx);
        done({
          content: [{ type: "text", text: JSON.stringify(result.data) }],
          structuredContent: { data: result.data },
          _meta: { "beam.x21labs.com/change": result.change },
        });
      } catch (e) {
        done({
          isError: true,
          content: [{ type: "text", text: e instanceof Error ? e.message : "Tool failed" }],
        });
      }
    };
  });
  return () => active?.postMessage({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
}
