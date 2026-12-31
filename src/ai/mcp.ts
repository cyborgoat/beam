import { t } from "../i18n.ts";
import { SandboxWorker } from "../plugins/sandbox";
import { commands } from "../bindings";
import { agentRequest, type Provider } from "./access";
import { checkArguments, type TransferRequest, type TransferResult, type MentionItem, type MentionPageRequest, type ToolDefinition, type ToolField, type ToolResult } from "@beam/plugin-sdk";

export type Spec = {
  name: string;
  title?: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, ToolField>; required: string[] };
  _meta: { "beam.x21labs.com/access": ToolDefinition["access"]; "beam.x21labs.com/aliases"?: string[]; "beam.x21labs.com/progress"?: string };
};
type Reply = {
  supportedVersions?: string[];
  capabilities?: { tools?: object; mentionItems?: boolean; mentionBrowser?: { folders?: boolean }; transfer?: boolean };
  transfer?: TransferResult;
  items?: MentionItem[];
  nextCursor?: string;
  tools: Spec[];
  isError?: boolean;
  content?: { text: string }[];
  structuredContent: { data: unknown };
  _meta?: { "beam.x21labs.com/change"?: ToolResult["change"] };
};
type Scope = { signal: AbortSignal; profile: string };
type Read = { kind: string; key?: string; id?: string; query?: string; workspace?: string; folder?: string };
export type Overlay = Map<string, string | null>;

const meta = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "Beam", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

// Tool inputs are flat fields. Preserve array order, ignore object key order.
export function toolCallKey(name: string, args: Record<string, unknown>) {
  return JSON.stringify([name, Object.keys(args).sort().map(key => [key, args[key]])]);
}

export async function connection(provider: Provider, scope: Scope) {
  const { signal, profile } = scope;
  const { id, revision } = provider;
  const bundle = await commands.pluginLoadBundle(id, provider.commands[0].id);
  if (bundle.revision !== revision) throw Error(t("Plugin changed."));
  signal.throwIfAborted();
  const worker = new SandboxWorker("beam-tools-" + id, bundle.code, close, signal);
  const { port1, port2 } = new MessageChannel();
  let seq = 0;
  let closed = false;
  let pending: ((error?: string, result?: Reply) => void) | undefined;
  function close(message = t("Tool unavailable. Start a new turn.")) {
    if (closed) return;
    closed = true;
    port1.onmessage = port1.onmessageerror = null;
    port1.close();
    port2.close();
    worker.close();
    pending?.(message);
  }
  port1.onmessageerror = () => close(t("Invalid tool response."));
  function idle({ data }: MessageEvent) {
    if (data?.jsonrpc === "2.0" && data.method === "notifications/tools/list_changed") close();
  }
  port1.onmessage = idle;
  // Only this private port is serviced. Standard command RPCs, including
  // direct writes, HTTP, clipboard and navigation, are intentionally absent.
  worker.post(
    { type: "beam.mcp", name: id, version: bundle.version, preferences: bundle.preferences },
    [port2],
  );
  async function read(req: Read, overlay: Overlay, methodRefresh: boolean) {
    await agentRequest("check", null, provider, profile);
    signal.throwIfAborted();
    if (req.kind === "get" && typeof req.key === "string") {
      const key = id + ":" + req.key;
      if (overlay.has(key)) return overlay.get(key);
      return commands.pluginStorageGet(id, revision, req.key);
    }
    if (req.kind === "inspect_folder") return agentRequest("folder", req, provider, profile);
    if (req.kind === "search" && typeof req.query === "string" && req.query.length <= 512)
      return agentRequest("workspace", { kind: "search", query: req.query, refresh: methodRefresh }, provider, profile);
    if (req.kind === "read_document" && typeof req.id === "string")
      return agentRequest("workspace", { kind: "read_document", id: req.id }, provider, profile);
    throw Error(t("Unsupported tool read."));
  }
  function rpc(method: string, params: object = {}, overlay: Overlay = new Map()) {
    if (closed || pending) throw Error(t("Tool unavailable. Start a new turn."));
    const request = ++seq;
    return new Promise<Reply>((resolve, reject) => {
      signal.throwIfAborted();
      let reads = 0;
      pending = finish;
      const cancel = worker.timeout(() => finish(t("Tool timed out.")), 15000);
      function finish(error?: string, result?: Reply) {
        if (pending !== finish) return;
        pending = undefined;
        cancel();
        if (!closed) port1.onmessage = idle;
        if (error || !result) {
          close();
          reject(Error(error || t("Missing result")));
        } else resolve(result);
      }
      port1.onmessage = async ({ data }) => {
        if (data?.read && (method === "tools/call" || method === "beam/mentionItems") && ++reads <= 32) {
          try {
            const value = await read(data.read, overlay, method === "tools/call" || data.read.refresh === true);
            if (pending === finish) port1.postMessage({ seq: data.seq, value });
          } catch (e) {
            if (pending === finish) port1.postMessage({ seq: data.seq, error: String(e) });
          }
          return;
        }
        if (data?.jsonrpc !== "2.0" || data.id !== request || data.result?.resultType !== "complete")
          return finish(t("Invalid tool response."));
        finish(undefined, data.result);
      };
      try {
        port1.postMessage({ jsonrpc: "2.0", id: request, method, params: { ...params, _meta: meta } });
      } catch {
        finish(t("Could not send tool request."));
      }
    });
  }
  const info = await rpc("server/discover");
  if (
    !Array.isArray(info.supportedVersions) ||
    !info.supportedVersions.includes(meta["io.modelcontextprotocol/protocolVersion"]) ||
    !info.capabilities?.tools
  ) {
    close();
    throw Error(t("Incompatible tool server."));
  }
  const { tools } = await rpc("tools/list");
  try {
    if (!Array.isArray(tools) || tools.length > 32 || JSON.stringify(tools).length > 64000) {
      throw Error(t("Invalid tool catalog."));
    }
  } catch {
    close();
    throw Error(t("Invalid tool catalog."));
  }
  return {
    tools,
    transfer: info.capabilities.transfer && provider.transfer ?
      async (request: TransferRequest, before: string | null) => {
        const result = await rpc("beam/transfer", { request, before });
        if (!result.transfer || result.isError) throw Error("Invalid transfer");
        return result.transfer;
      } : undefined,
    hasItems: info.capabilities.mentionItems === true,
    folders: info.capabilities.mentionBrowser?.folders === true,
    async items(request: MentionPageRequest | { ids: string[] }) {
      if (!info.capabilities?.mentionItems) return { items: [] };
      const ids = "ids" in request ? request.ids : undefined;
      const query = "query" in request ? request.query.slice(0, 512) : "";
      const page = info.capabilities.mentionBrowser && "limit" in request ? { ...request, query } : undefined;
      const { items, nextCursor } = await rpc("beam/mentionItems", { query, ids, page });
      if (!Array.isArray(items) || items.length > (ids?.length ?? page?.limit ?? 40)) throw Error(t("Invalid matches"));
      const seen = new Set<string>();
      const valid = (s: unknown, max: number) => typeof s === "string" && s.trim() && s.length <= max && !/[\r\n\0]/.test(s);
      const rows = items.filter(item => {
        if (!item || !valid(item.id, item.kind === "folder" ? 640 : 256) || !valid(item.title, 512) || seen.has(item.id) ||
            (item.kind !== undefined && (item.kind !== "folder" || !info.capabilities?.mentionBrowser?.folders)) ||
            (item.detail !== undefined && !valid(item.detail, 256))) return false;
        seen.add(item.id);
        return true;
      });
      if ("ids" in request) return { items: rows };
      if (page) {
        if (nextCursor !== undefined && (!valid(nextCursor, 256) || nextCursor === request.cursor)) throw Error(t("Invalid matches"));
        return { items: rows, nextCursor };
      }
      // Older providers return a single bounded array.
      const start = Number(request.cursor ?? 0);
      const end = start + request.limit;
      return { items: rows.slice(start, end), nextCursor: end < rows.length ? String(end) : undefined };
    },
    async call(tool: Spec, args: unknown, overlay: Overlay) {
      checkArguments(tool.inputSchema, args);
      return rpc("tools/call", { name: tool.name, arguments: args }, overlay);
    },
  };
}
