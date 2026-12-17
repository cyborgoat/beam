import { notesApi } from "./library.js";
import type { RpcParams, RpcResult } from "./protocol.js";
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

export interface CommandContext {
  commandId: string;
  argument: string | null;
  preferences: Record<string, string>;
  capabilities: readonly string[];
  notes: ReturnType<typeof notesApi>;
  storage: StorageApi;
  files: FilesApi;
  copyText(text: string, options?: { hide?: boolean }): Promise<void>;
  openUrl(url: string): Promise<void>;
  showToast(message: string): Promise<void>;
  popToRoot(): Promise<void>;
  closeLauncher(): Promise<void>;
  rerender(): void;
}

export interface RenderContext {
  commandId: string;
  preferences: Record<string, string>;
  capabilities: readonly string[];
}

export interface CommandHandler<State> {
  init(ctx: CommandContext): Promise<State> | State;
  render(state: State, ctx: RenderContext): PluginView;
  onEvent(
    event: PluginEvent,
    state: State,
    ctx: CommandContext,
  ): Promise<State | void> | State | void;
}

export interface PluginDefinition extends ViewLayout {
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
  const scope = globalThis as unknown as WorkerScope;
  let nextRpcId = 1;
  const pendingRpc = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();

  let activeHandler: CommandHandler<unknown> | null = null;
  let activeState: unknown = undefined;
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
      }, method === "files.pick" || method === "notes.choose" ? 300000 : 30000);
      pendingRpc.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value as RpcResult<M>); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      scope.postMessage({ type: "rpc", id, method, params });
    });
  }

  function emitRender(eventId?: number) {
    if (!activeHandler) return;
    try {
      const view = activeHandler.render(activeState, {
        commandId: activeCommandId,
        preferences: activePreferences,
        capabilities,
      });
      const preferredHeight = view.preferredHeight ?? definition.preferredHeight;
      scope.postMessage({ type: "render", view: { ...view, preferredHeight }, eventId });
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
      commandId: activeCommandId,
      argument: activeArgument,
      preferences: activePreferences,
      capabilities,
      notes: notesApi(() => rpc("notes.choose"), request => rpc("notes.request", { request })),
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
        if (message.type === "mount") {
          const handler = definition.commands[message.commandId];
          if (!handler) {
            throw new Error(`Unknown plugin command: ${message.commandId}`);
          }
          activeCommandId = message.commandId;
          activeArgument = message.argument ?? null;
          capabilities = message.capabilities ?? [];
          activePreferences = message.preferences ?? {};
          activeState = await handler.init(buildContext());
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

  scope.postMessage({ type: "ready", protocolVersion: 1, capabilities: ["eventAck"], acknowledgesEvents: true });
}
