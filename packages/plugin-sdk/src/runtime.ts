import { registerSearch, type SearchHandler, type SearchItem } from "./search.js";
import { registerTools, type ToolDefinition, type TransferHandler, type MentionItems, type MentionBrowser } from "./tools.js";
import { workspaceApi } from "./workspace.js";
import { rpcTimeoutMs, type RpcParams, type RpcResult } from "./protocol.js";
import type {
  HostToWorkerMessage,
  PluginEvent,
  PluginView,
  ViewLayout,
  RpcMethod,
  StoredFile,
  WorkerToHostMessage,
} from "./schema.js";

export interface StorageApi {
  get(key: string): Promise<string | null>;
  getJson<T>(key: string): Promise<T | null>;
  set(key: string, value: string): Promise<void>;
  setJson(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  list(): Promise<string[]>;
}

export interface FilesApi {
  pick(options?: { multiple?: boolean }): Promise<StoredFile[]>;
  open(fileId: string): Promise<void>;
  reveal(fileId: string): Promise<void>;
  delete(fileId: string): Promise<void>;
}

export interface HttpOptions {
  method?: "GET" | "POST";
  body?: string;
  authenticated?: boolean;
  signal?: AbortSignal;
  onChunk?: (text: string) => void;
}

/** Keep screen state in the worker. Pass key to the current view as navigationKey. */
export function createNavigation<T>(root: T) {
  let next = 0;
  const stack = [{ key: "0", state: root }];
  return {
    get canGoBack() { return stack.length > 1; },
    get current() { return stack[stack.length - 1].state; },
    get key() { return stack[stack.length - 1].key; },
    push(state: T) { stack.push({ key: String(++next), state }); },
    pop() {
      if (stack.length === 1) return false;
      stack.pop();
      return true;
    },
  };
}

interface PresentationContext {
  locale?: string;
  presentation: "inline" | "tab" | "picker" | "settings";
  documentId?: string;
  openDocuments: readonly string[];
}

export interface RenderContext extends PresentationContext {
  commandId: string;
  preferences: Record<string, string>;
  capabilities: readonly string[];
}

export interface CommandContext extends RenderContext {
  tabs: {
    open(documentId: string): Promise<void>;
    create(argument?: string): Promise<void>;
    close(): Promise<void>;
  };
  http(url: string, options?: HttpOptions): Promise<{ status: number; body: string }>;
  readCalendar(fileId: string): Promise<string>;
  argument: string | null;
  workspace: ReturnType<typeof workspaceApi>;
  searchItems: {
    list(): Promise<SearchItem[]>;
    save(item: SearchItem): Promise<SearchItem[]>;
    remove(item: SearchItem): Promise<SearchItem[]>;
  };
  storage: StorageApi;
  files: FilesApi;
  copyText(text: string, options?: { hide?: boolean }): Promise<void>;
  openUrl(url: string): Promise<void>;
  showToast(message: string): Promise<void>;
  popToRoot(): Promise<void>;
  closeLauncher(): Promise<void>;
  rerender(): void;
}

export interface CommandHandler<State> {
  init(ctx: CommandContext): Promise<State> | State;
  /** Called on the event queue after all prior edits. Return JSON-serializable data. */
  exportState?(state: State): unknown;
  restoreState?(snapshot: unknown, ctx: CommandContext): Promise<State> | State;
  render(state: State, ctx: RenderContext): PluginView;
  onEvent(
    event: PluginEvent,
    state: State,
    ctx: CommandContext,
  ): Promise<State | void> | State | void;
}

export interface PluginDefinition extends Pick<ViewLayout, "preferredHeight"> {
  onSearch?: SearchHandler;
  tools?: Record<string, ToolDefinition>;
  mentionItems?: MentionItems;
  mentionBrowser?: MentionBrowser;
  transfer?: TransferHandler;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  commands: Record<string, CommandHandler<any>>;
}

export function defineCommand<State>(handler: CommandHandler<State>): CommandHandler<State> {
  return handler;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<HostToWorkerMessage>) => void) | null;
  postMessage(message: WorkerToHostMessage): void;
}

export function definePlugin(definition: PluginDefinition): void {
  if (definition.onSearch) registerSearch(definition.onSearch);
  if (definition.tools) registerTools(definition.tools, definition.mentionItems, definition.transfer, definition.mentionBrowser);
  const scope = globalThis as unknown as WorkerScope;
  let nextRpcId = 1;
  let nextRequest = 0;
  const streams = new Map<string, (text: string) => void>();
  const pendingRpc = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();

  let activeHandler: CommandHandler<unknown> | null = null;
  let activeState: unknown = undefined;
  let surface: PresentationContext = { presentation: "inline", openDocuments: [] };
  let activeCommandId = "";
  let activeArgument: string | null = null;
  let capabilities: readonly string[] = [];
  let activePreferences: Record<string, string> = {};
  let eventChain: Promise<void> = Promise.resolve();

  function rpc<M extends RpcMethod>(method: M, ...args: keyof RpcParams<M> extends never ? [] : [RpcParams<M>]): Promise<RpcResult<M>> {
    const params = args[0];
    const id = nextRpcId++;
    return new Promise<RpcResult<M>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        reject(new Error("Plugin request timed out: " + method));
      }, rpcTimeoutMs(method));
      pendingRpc.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value as RpcResult<M>); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      scope.postMessage({ type: "rpc", id, method, params });
    });
  }

  let sidebar: PluginView["sidebar"];
  function emitRender(eventId?: number) {
    if (!activeHandler) return;
    try {
      const view = activeHandler.render(activeState, {
        ...surface,
        commandId: activeCommandId,
        preferences: activePreferences,
        capabilities,
      });
      const preferredHeight = view.preferredHeight ?? definition.preferredHeight;
      const reuseSidebar = !!sidebar && view.sidebar === sidebar;
      sidebar = view.sidebar;
      scope.postMessage({ type: "render", view: { ...view, sidebar: reuseSidebar ? undefined : sidebar, preferredHeight }, reuseSidebar, eventId });
    } catch (error) {
      scope.postMessage({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
        eventId,
      });
    }
  }

  function buildContext(): CommandContext {
    return {
      ...surface,
      tabs: {
        open: documentId => rpc("tabs.open", { documentId }),
        create: (argument = "") => rpc("tabs.create", {argument}),
        close: () => rpc("tabs.close"),
      },
      commandId: activeCommandId,
      argument: activeArgument,
      preferences: activePreferences,
      capabilities,
      readCalendar: fileId => rpc("calendar.read", { fileId }),
      async http(url, { method = "GET", body, authenticated = false, signal, onChunk } = {}) {
        signal?.throwIfAborted();
        const requestId = String(++nextRequest);
        const cancel = () => {
          streams.delete(requestId);
          void rpc("http.cancel", { requestId }).catch(() => {});
        };
        if (onChunk) streams.set(requestId, onChunk);
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          const result = await rpc("http.request", { requestId,
            request: JSON.stringify({ url, method, body, authenticated, stream: !!onChunk }) });
          signal?.throwIfAborted();
          return result;
        } catch (error) {
          signal?.throwIfAborted();
          throw error;
        } finally {
          streams.delete(requestId);
          signal?.removeEventListener("abort", cancel);
        }
      },
      get workspace() {
        return workspaceApi(() => rpc("workspace.choose"), (request, dialog) =>
          rpc(dialog ? "workspace.folder" : "workspace.request", { request }), this.storage, action => rpc("workspace.manage", { action }));
      },
      searchItems: {
        list: () => rpc("search.items", { change: "" }),
        save: item => rpc("search.items", { change: JSON.stringify({ save: item }) }),
        remove: item => rpc("search.items", { change: JSON.stringify({ remove: item }) }),
      },
      storage: {
        get: (key) => rpc("storage.get", { key }),
        async getJson<T>(key: string) {
          const raw = await rpc("storage.get", { key });
          if (raw === null) return null;
          return JSON.parse(raw) as T;
        },
        set: (key, value) => rpc("storage.set", { key, value }),
        setJson: (key, value) =>
          rpc("storage.set", { key, value: JSON.stringify(value) }),
        remove: (key) => rpc("storage.remove", { key }),
        list: () => rpc("storage.list"),
      },
      files: {
        pick: (options) =>
          rpc("files.pick", { multiple: options?.multiple ?? true }),
        open: (fileId) => rpc("files.open", { fileId }),
        reveal: (fileId) => rpc("files.reveal", { fileId }),
        delete: (fileId) => rpc("files.delete", { fileId }),
      },
      copyText: (text, options) =>
        rpc("clipboard.copy", { text, hide: options?.hide ?? false }),
      openUrl: (url) => rpc("url.open", { url }),
      showToast: (message) => rpc("toast.show", { message }),
      popToRoot: () => rpc("nav.pop"),
      closeLauncher: () => rpc("nav.close"),
      rerender: () => emitRender(),
    };
  }

  scope.onmessage = (event: MessageEvent<HostToWorkerMessage>) => {
    const message = event.data;
    if (message.type === "http_chunk") {
      streams.get(message.requestId)?.(message.text);
      return;
    }
    if (message.type === "rpc_result") {
      const entry = pendingRpc.get(message.id);
      if (!entry) return;
      pendingRpc.delete(message.id);
      if (message.ok) entry.resolve(message.value);
      else entry.reject(new Error(message.error));
      return;
    }

    eventChain = eventChain
      .then(async () => {
        if (message.type === "checkpoint") {
          try {
            const snapshot = message.exportState ? JSON.stringify(await activeHandler?.exportState?.(activeState)) : undefined;
            if (message.exportState && snapshot === undefined) throw new Error("This editor cannot transfer its current state.");
            scope.postMessage({ type: "checkpoint", id: message.id, snapshot });
          } catch (error) {
            scope.postMessage({ type: "checkpoint", id: message.id, error: String(error) });
          }
          return;
        }
        if (message.type === "mount") {
          const handler = definition.commands[message.commandId];
          if (!handler) {
            throw new Error(`Unknown plugin command: ${message.commandId}`);
          }
          activeCommandId = message.commandId;
          activeArgument = message.argument ?? null;
          capabilities = message.capabilities ?? [];
          activePreferences = message.preferences ?? {};
          surface = { locale: message.locale, presentation: message.presentation ?? "inline", documentId: message.documentId,
            openDocuments: message.openDocuments ?? [] };
          if (message.snapshot !== undefined) {
            if (!handler.restoreState) throw new Error("This editor cannot restore drafts.");
            activeState = await handler.restoreState(JSON.parse(message.snapshot), buildContext());
          } else {
            activeState = await handler.init(buildContext());
          }
          sidebar = undefined;
          activeHandler = handler;
          emitRender();
          return;
        }

        if (message.type === "event" && activeHandler) {
          if (message.event.type === "preferences_change") {
            activePreferences = message.event.preferences;
          }
          const next = await activeHandler.onEvent(
            message.event,
            activeState,
            buildContext(),
          );
          if (next !== undefined) {
            activeState = next;
          }
          emitRender(message.eventId);
        }
      })
      .catch((error) => {
        scope.postMessage({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
          eventId: message.type === "event" ? message.eventId : undefined,
        });
      });
  };

  scope.postMessage({ type: "ready", protocolVersion: 1, acknowledgesEvents: true });
}
