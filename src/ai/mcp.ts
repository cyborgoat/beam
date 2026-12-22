import { commands } from "../bindings";
import { agentRequest, type Provider } from "./access";
import { checkArguments, type ToolDefinition, type ToolField, type ToolResult } from "@beam/plugin-sdk";

export type Spec = {
  name: string;
  title?: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, ToolField>; required: string[] };
  _meta: { "beam.x21labs.com/access": ToolDefinition["access"]; "beam.x21labs.com/aliases"?: string[]; "beam.x21labs.com/progress"?: string };
};
type Reply = {
  supportedVersions?: string[];
  capabilities?: { tools?: object };
  tools: Spec[];
  isError?: boolean;
  content?: { text: string }[];
  structuredContent: { data: unknown };
  _meta?: { "beam.x21labs.com/change"?: ToolResult["change"] };
};
type Scope = { signal: AbortSignal; profile: string; bootstrap: string };
type Read = { kind: string; key?: string; id?: string; query?: string; notebook?: string; folder?: string };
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
  const { signal, profile, bootstrap } = scope;
  const { id, revision } = provider;
  const bundle = await commands.pluginLoadBundle(id, provider.commands[0].id);
  if (bundle.revision !== revision) throw Error("Plugin changed.");
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([bootstrap, "\n", bundle.code], { type: "text/javascript" }));
  const worker = new Worker(url, { name: "beam-tools-" + id });
  const { port1, port2 } = new MessageChannel();
  let seq = 0,
    invalid = false;
  port1.addEventListener("message", ({ data }) => {
    if (data?.jsonrpc === "2.0" && data.method === "notifications/tools/list_changed") invalid = true;
  });
  function close() {
    invalid = true;
    signal.removeEventListener("abort", close);
    port1.close();
    worker.terminate();
    URL.revokeObjectURL(url);
  }
  signal.addEventListener("abort", close, { once: true });
  // Only this private port is serviced. Standard command RPCs, including
  // direct writes, HTTP, clipboard and navigation, are intentionally absent.
  worker.postMessage(
    { type: "beam.mcp", name: id, version: bundle.version, preferences: bundle.preferences },
    [port2],
  );
  async function read(req: Read, overlay: Overlay) {
    await agentRequest("check", null, provider, profile);
    signal.throwIfAborted();
    if (req.kind === "get" && typeof req.key === "string") {
      const key = id + ":" + req.key;
      if (overlay.has(key)) return overlay.get(key);
      return commands.pluginStorageGet(id, revision, req.key);
    }
    if (req.kind === "inspect_folder") return agentRequest("folder", req, provider, profile);
    if (req.kind === "search" && typeof req.query === "string" && req.query.length <= 512)
      return JSON.parse(
        await commands.pluginNotes(id, revision, { kind: "search", query: req.query, refresh: true }),
      );
    if (req.kind === "read_document" && typeof req.id === "string")
      return JSON.parse(await commands.pluginNotes(id, revision, { kind: "read_document", id: req.id }));
    throw Error("Unsupported tool read.");
  }
  function rpc(method: string, params: object = {}, overlay: Overlay = new Map()) {
    if (invalid) throw Error("Tool unavailable. Start a new turn.");
    const request = ++seq;
    return new Promise<Reply>((resolve, reject) => {
      signal.throwIfAborted();
      let reads = 0;
      const abort = () => finish("Tool interrupted.");
      const timer = window.setTimeout(() => finish("Tool timed out."), 15000);
      signal.addEventListener("abort", abort, { once: true });
      function finish(error?: string, result?: Reply) {
        window.clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        port1.onmessage = null;
        if (error || !result) {
          close();
          reject(Error(error || "Missing result"));
        } else resolve(result);
      }
      worker.onerror = () => finish("Tool worker failed.");
      port1.onmessage = async ({ data }) => {
        if (data?.read && method === "tools/call" && ++reads <= 32) {
          try {
            port1.postMessage({ seq: data.seq, value: await read(data.read, overlay) });
          } catch (e) {
            port1.postMessage({ seq: data.seq, error: String(e) });
          }
          return;
        }
        if (data?.jsonrpc !== "2.0" || data.id !== request || data.result?.resultType !== "complete")
          return finish("Invalid tool response.");
        finish(undefined, data.result);
      };
      port1.postMessage({ jsonrpc: "2.0", id: request, method, params: { ...params, _meta: meta } });
    });
  }
  const info = await rpc("server/discover");
  if (
    !info.supportedVersions?.includes(meta["io.modelcontextprotocol/protocolVersion"]) ||
    !info.capabilities?.tools
  ) {
    close();
    throw Error("Incompatible tool server.");
  }
  const { tools } = await rpc("tools/list");
  if (!Array.isArray(tools) || tools.length > 32 || JSON.stringify(tools).length > 64000) {
    close();
    throw Error("Invalid tool catalog.");
  }
  return {
    tools,
    async call(tool: Spec, args: unknown, overlay: Overlay) {
      checkArguments(tool.inputSchema, args);
      return rpc("tools/call", { name: tool.name, arguments: args }, overlay);
    },
  };
}
