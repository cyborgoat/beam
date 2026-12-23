import type { LaunchArgument } from "../launcherActivation";
import { AI_CHAT_ID } from "../ai/access";
import type { Broker, SideContext, ToolRun } from "../ai/broker";
import { Channel } from "@tauri-apps/api/core";
import { rpcTimeoutMs, viewError, validMessage, validateRpc, type RpcMethod } from "@beam/plugin-sdk";
import type {
  HostToWorkerMessage,
  PluginEvent,
  PluginView,
  WorkerToHostMessage,
} from "@beam/plugin-sdk";
import { commands, type PluginBundle, type PluginPermission } from "../bindings";
import { errorMessage } from "../preferences-client";

const SANDBOX_BOOTSTRAP = `"use strict";
(() => {
  const blocked = [
    "fetch",
    "XMLHttpRequest",
    "WebSocket",
    "EventSource",
    "importScripts",
    "indexedDB",
    "caches",
    "openDatabase",
  ];
  for (const key of blocked) {
    try {
      Object.defineProperty(globalThis, key, {
        value: undefined,
        configurable: false,
        writable: false,
      });
    } catch {
      try {
        globalThis[key] = undefined;
      } catch {}
    }
  }
})();
`;

export interface TabMount {
  presentation: "tab" | "picker";
  revision: number;
  documentId?: string;
  openDocuments?: string[];
  snapshot?: string;
  onAction: (action: "tabs.open" | "tabs.create" | "tabs.close", documentId?: string) => void;
}

export interface PluginSessionCallbacks {
  onToolRun?: (chatId: string, run?: ToolRun) => void;
  onRender: (view: PluginView, eventId?: number) => void;
  onToast: (message: string) => void;
  onError: (message: string, fatal: boolean, eventId?: number) => void;
  onPop: () => void;
  onLoading: () => void;
  onLoaded: (bundle: PluginBundle) => void;
}

const pendingWrites = new Map<string, Set<Promise<unknown>>>();

// A stable opaque id lets a worker separate local state even for identical endpoints.
function workerPreferences(bundle: PluginBundle) {
  return bundle.profile_id ? { ...bundle.preferences, "network.profileId": bundle.profile_id } : bundle.preferences;
}

function samePreferences(left: Record<string, string>, right: Record<string, string>) {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

export class PluginSession {
  private broker?: Broker;
  private snapshots = new Map<string, string | null>();
  private checkpointId = 0;
  private checkpoints = new Map<number, (snapshot?: string, error?: string) => void>();
  private latest?: PluginView;
  private worker: Worker | null = null;
  private blobUrl: string | null = null;
  private bundle: PluginBundle | null = null;
  private disposed = false;
  private mounted = false;
  private rendered = false;
  private acknowledgesEvents = false;
  private eventId = 0;
  private lastResponse = 0;
  private panelError?: string;
  private request = 0;
  private startupTimer: number | undefined;
  private extendedForPicker = false;
  private actionTimer?: number;
  private actionDeadline = 0;
  private requests = new Map<string, { revision: number; id: string }>();
  private permissions = new Set<PluginPermission>();

  private awaitStartup(timeout: number, message: string) {
    window.clearTimeout(this.startupTimer);
    this.startupTimer = window.setTimeout(() => this.fail(message), timeout);
  }

  constructor(
    public readonly pluginId: string,
    public readonly commandId: string,
    private readonly argument: LaunchArgument,
    private readonly callbacks: PluginSessionCallbacks,
    private readonly tab?: TabMount,
    private readonly sideContext?: (chatId: string) => SideContext,
  ) {}

  async refresh(force = false): Promise<void> {
    const request = ++this.request;
    try {
      const bundle = await commands.pluginLoadBundle(this.pluginId, this.commandId);
      if (this.disposed || request !== this.request) return;

      if (this.tab && (!bundle.presentation || bundle.revision !== this.tab.revision)) {
        throw new Error("This plugin changed. Copy any unsaved work before closing this tab.");
      }
      const previous = this.bundle;
      const sameWorker = this.worker && previous && previous.revision === bundle.revision && previous.code === bundle.code &&
        this.permissions.size === bundle.permissions.length && bundle.permissions.every((permission) => this.permissions.has(permission));
      this.bundle = bundle;
      if (!force && sameWorker) {
        this.callbacks.onLoaded(bundle);
        if (this.mounted && (previous.profile_id !== bundle.profile_id || !samePreferences(previous.preferences, bundle.preferences))) {
          this.post({ type: "event", event: { type: "preferences_change", preferences: workerPreferences(bundle) } });
        }
        return;
      }

      this.stopWorker();
      this.callbacks.onLoading();
      await Promise.allSettled(pendingWrites.get(this.pluginId) ?? []);
      if (this.disposed || request !== this.request) return;
      this.permissions = new Set(bundle.permissions);
      this.callbacks.onLoaded(bundle);

      if (bundle.plugin_id === AI_CHAT_ID) {
        const { Broker } = await import("../ai/broker");
        if (this.disposed || request !== this.request) return;
        this.broker = new Broker();
      }
      const blob = new Blob([SANDBOX_BOOTSTRAP, "\n", bundle.code], {
        type: "text/javascript",
      });
      this.blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(this.blobUrl, { name: `beam-plugin-${this.pluginId}` });
      this.worker = worker;
      this.awaitStartup(10_000, "Plugin worker did not become ready.");

      worker.onmessage = (event: MessageEvent<WorkerToHostMessage>) => {
        if (this.worker !== worker) return;
        const message = event.data as { type: string; chatId?: string };
        if (this.broker && message?.type === "agent" && message.chatId && event.ports.length) {
          const { chatId } = message;
          this.broker.attach(event.ports[0], SANDBOX_BOOTSTRAP, this.sideContext?.(chatId),
            run => this.callbacks.onToolRun?.(chatId, run), chatId);
          return;
        }
        this.handleWorkerMessage(event.data);
      };

      worker.onerror = (event) => {
        if (this.worker === worker) this.fail(event.message || "Plugin crashed unexpectedly.");
      };

      worker.onmessageerror = () => {
        if (this.worker === worker) this.fail("Plugin sent an unreadable message.");
      };
    } catch (reason) {
      if (!this.disposed && request === this.request) this.fail(errorMessage(reason));
    }
  }

  dispatch(event: PluginEvent): number | undefined {
    // The SDK serializes events behind mount. Don't lose a commit that lands
    // after the initial storage read but before the worker's first render.
    if (!this.rendered && !(this.mounted && event.type === "agent_data_change")) return undefined;
    const eventId = this.acknowledgesEvents ? ++this.eventId : undefined;
    // Repeated typing must not keep a wedged worker alive indefinitely.
    if (eventId !== undefined && this.actionTimer === undefined) this.awaitAction();
    this.post({ type: "event", event, eventId });
    return eventId;
  }

  undoAction(chatId: string) {
    return this.broker?.undoAction(chatId, this.sideContext?.(chatId)?.excluded);
  }

  discardUndo(chatId?: string) {
    if (chatId) this.broker?.forget(chatId);
    else this.broker?.retain();
  }

  async mentionCatalog(chatId: string, signal: AbortSignal) {
    if (!this.broker) return [];
    const { mentionCatalog } = await import("../ai/broker");
    return mentionCatalog(SANDBOX_BOOTSTRAP, signal, this.sideContext?.(chatId));
  }

  async openPanel(snapshot?: string) {
    this.panelError = undefined;
    this.dispatch({ type: "panel_open", snapshot });
    await this.checkpoint();
    if (this.panelError) throw new Error(this.panelError);
  }

  private draftKey?: string;
  private draftWrite: Promise<void> = Promise.resolve();

  // Serialize stage, transfer and release, including worker replacements.
  private draft(key: string, value: string | null, release = false) {
    const revision = this.bundle!.revision;
    this.draftWrite = this.trackWrite(this.draftWrite.catch(() => {}).then(() =>
      commands.pluginDraft(this.pluginId, revision, key, value, release)).then(() => {}));
    void this.draftWrite.catch(() => this.callbacks.onToast("Could not save a recovery copy. Save your work before closing."));
    return this.draftWrite;
  }

  async discardRecovery(notify = true) {
    const key = this.draftKey;
    if (!key || !this.bundle) return;
    await this.draftWrite.catch(() => {});
    await this.trackWrite(commands.pluginStorageRemove(this.pluginId, this.bundle.revision, key));
    this.draftKey = undefined;
    if (notify && this.worker && this.rendered) {
      this.dispatch({ type: "draft_discard", key });
      await this.checkpoint();
    }
  }

  private releaseDraft() {
    if (this.draftKey) void this.draft(this.draftKey, null, true);
    this.draftKey = undefined;
  }

  // The SDK processes this after preceding events, including async saves.
  async checkpoint(exportState = false) {
    if (!this.worker || !this.rendered) throw new Error("The editor is unavailable.");
    const id = ++this.checkpointId;
    const snapshot = await new Promise<string | undefined>((resolve, reject) => {
      const timer = window.setTimeout(() => this.checkpoints.get(id)?.(undefined, "The editor is busy. Try again."), 35000);
      this.checkpoints.set(id, (value, error) => {
        window.clearTimeout(timer);
        this.checkpoints.delete(id);
        if (error || (exportState && value === undefined)) reject(new Error(error || "Missing editor state."));
        else resolve(value);
      });
      this.post({ type: "checkpoint", id, exportState });
    });
    await Promise.all(pendingWrites.get(this.pluginId) ?? []);
    if (this.draftKey) await this.draft(this.draftKey, null);
    return { snapshot, tab: this.latest?.tab };
  }

  private awaitAction(method?: RpcMethod) {
    const timeout = rpcTimeoutMs(method) + 5_000;
    const deadline = Date.now() + timeout;
    if (deadline <= this.actionDeadline) return;
    window.clearTimeout(this.actionTimer);
    this.actionDeadline = deadline;
    this.actionTimer = window.setTimeout(() => {
      this.fail("The plugin stopped responding. Check whether your last action completed before trying again.");
    }, timeout);
  }

  private clearActionTimer() {
    window.clearTimeout(this.actionTimer);
    this.actionTimer = undefined;
    this.actionDeadline = 0;
  }

  // Cancel unapproved actions immediately, then flush the inline history record.
  async closeSideChat() {
    this.broker?.dispose();
    if (!this.rendered) return this.terminate();
    this.dispatch({ type: "panel_close" });
    try {
      await this.checkpoint();
    } catch {
      // A failed worker has already stopped.
    } finally {
      this.terminate();
    }
  }

  terminate(): void {
    this.disposed = true;
    this.stopWorker();
  }

  private fail(message: string) {
    this.stopWorker();
    this.callbacks.onError(message, true);
  }

  private stopWorker() {
    this.releaseDraft();
    this.broker?.dispose();
    this.broker = undefined;
    this.snapshots.clear();
    for (const { revision, id } of this.requests.values()) {
      void commands.pluginCancelHttp(this.pluginId, revision, id).catch(() => {});
    }
    this.requests.clear();
    for (const finish of this.checkpoints.values()) finish(undefined, "The editor was interrupted.");
    this.latest = undefined;
    this.clearActionTimer();
    this.eventId = this.lastResponse = 0;
    this.mounted = false;
    this.extendedForPicker = false;
    this.rendered = false;
    this.acknowledgesEvents = false;
    window.clearTimeout(this.startupTimer);
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.blobUrl) {
      URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = null;
    }
  }

  private post(message: HostToWorkerMessage): void {
    this.worker?.postMessage(message);
  }

  private handleWorkerMessage(message: WorkerToHostMessage): void {
    const diagnostic = message?.type === "render" ? message.view : undefined;
    if (!validMessage(message)) {
      this.fail(diagnostic ? viewError(diagnostic) : "Plugin sent an unreadable message.");
      return;
    }
    if (message.type === "checkpoint") {
      this.checkpoints.get(message.id)?.(message.snapshot, message.error);
      return;
    }
    if (message.type === "ready" && !this.mounted) {
      this.acknowledgesEvents = message.acknowledgesEvents === true || !!message.capabilities?.includes("eventAck");
      if (this.blobUrl) {
        URL.revokeObjectURL(this.blobUrl);
        this.blobUrl = null;
      }
      this.mounted = true;
      // Leave time for the SDK to report a timed-out request before terminating it.
      this.awaitStartup(rpcTimeoutMs() + 5_000, "Plugin did not finish initializing.");
      this.post({
        type: "mount",
        presentation: this.tab?.presentation ?? "inline",
        documentId: this.tab?.documentId,
        openDocuments: this.tab?.openDocuments,
        snapshot: this.tab?.snapshot,
        capabilities: [...(this.broker ? ["agent"] : []), "icons", "markdown", "code", "detailStatus", "split", "editor", "notes", "noteMetadata", "tags", "document", "composer", "preferredHeight", "suggestions", "colorField", "listControls", "formOutputs", "trackSelection",
          "chat", "transform", "grid", "calendar", "table", "viewControls", "viewStatus", "timeFields", "choiceFields",
          "compactViews", "reminders", "checklist", "calendarAgenda", "draftRecovery", "batchActions",
          ...(!this.tab ? ["maskedFields", "sensitiveSession", "temporaryClipboard", "passwordGenerator", "screenColor"] : []),
          "navigation", "http", "networkEndpoint", "chatActivity", "chatSessions", "calendarRead", "managedImages", ...(this.bundle?.presentation ? ["standaloneWindow", "chatPanel"] : [])],
        commandId: this.commandId,
        argument: typeof this.argument === "function" ? this.argument() : this.argument,
        preferences: this.bundle ? workerPreferences(this.bundle) : {},
      });
      return;
    }

    if ((message.type === "render" || message.type === "error") && message.eventId !== undefined) {
      if (message.eventId < this.lastResponse || message.eventId > this.eventId) return;
      if (message.eventId > this.lastResponse) {
        this.lastResponse = message.eventId;
        if (this.lastResponse === this.eventId) this.clearActionTimer();
        else this.awaitAction();
      }
    }
    if (message.type === "render") {
      if (!this.mounted) {
        this.fail("Plugin sent an unsupported view.");
        return;
      }
      const recovery = message.view.recovery;
      if (recovery?.key !== this.draftKey) this.releaseDraft();
      if (recovery && this.permissions.has("storage") && !message.view.sensitiveSession &&
          (recovery.key !== this.latest?.recovery?.key || recovery.value !== this.latest.recovery.value)) {
        this.draftKey = recovery.key;
        void this.draft(recovery.key, recovery.value);
      }
      this.rendered = true;
      this.latest = message.view;
      if (this.tab) this.tab.snapshot = undefined;
      window.clearTimeout(this.startupTimer);
      if (this.broker && message.view.kind === "chat" && message.view.sessions) {
        this.broker.retain(new Set(message.view.sessions.items.filter(item => item.state === "open").map(item => item.id)));
      }
      this.callbacks.onRender(message.view, message.eventId);
      return;
    }

    if (message.type === "error") {
      const error = typeof message.message === "string" ? message.message : "Plugin failed.";
      if (this.latest?.tab?.panel) this.panelError = error;
      if (this.rendered) this.callbacks.onError(error, false, message.eventId);
      else this.fail(error);
      return;
    }

    if (message.type === "rpc" && this.worker && this.mounted) {
      void this.handleRpc(this.worker, message.id, message.method, message.params);
    }
  }

  async thumbnail(fileId: string) {
    if (!this.bundle || !this.permissions.has("files:open")) throw new Error("Missing files:open permission.");
    return commands.pluginResource(this.pluginId, this.bundle.revision, fileId, "thumbnail");
  }

  async openLink(url: string) {
    if (!this.bundle || !this.permissions.has("open_url")) throw new Error("Plugin requires open_url permission.");
    await commands.pluginOpenUrl(this.pluginId, this.bundle.revision, url);
  }

  private trackWrite<T>(write: Promise<T>): Promise<T> {
    const writes = pendingWrites.get(this.pluginId) ?? new Set<Promise<unknown>>();
    pendingWrites.set(this.pluginId, writes);
    writes.add(write);
    const settled = () => {
      writes.delete(write);
      if (writes.size === 0) pendingWrites.delete(this.pluginId);
    };
    void write.then(settled, settled);
    return write;
  }

  private async handleRpc(worker: Worker, id: number, method: RpcMethod, params: unknown): Promise<void> {
    if (!this.bundle || worker !== this.worker) return;
    const revision = this.bundle.revision;
    try {
      const args = validateRpc(method, params, this.permissions);
      if (this.actionTimer !== undefined && rpcTimeoutMs(method) > rpcTimeoutMs()) {
        this.awaitAction(method);
      }
      if (!this.rendered && !this.extendedForPicker && (method === "files.pick" || method === "notes.choose")) {
        // A single extension per mount keeps repeated requests bounded.
        this.extendedForPicker = true;
        this.awaitStartup(rpcTimeoutMs(method) + 5_000, "Plugin did not finish choosing files.");
      }
      let result: unknown;
      switch (method) {
        case "calendar.read":
          result = await commands.pluginResource(this.pluginId, revision, String(args.fileId), "calendar");
          break;
        case "http.cancel": {
          const entry = this.requests.get(String(args.requestId));
          if (entry) await commands.pluginCancelHttp(this.pluginId, revision, entry.id);
          break;
        }
        case "http.request": {
          const requestId = String(args.requestId);
          if (this.requests.has(requestId) || this.requests.size >= 4) throw new Error("Too many active requests.");
          const entry = { id: crypto.randomUUID(), revision };
          this.requests.set(requestId, entry);
          const chunks = new Channel<string>();
          let received = 0;
          const stream = (text: string) => {
            if (this.worker !== worker || this.requests.get(requestId) !== entry) return;
            received += text.length;
            this.post({ type: "http_chunk", requestId, text });
          };
          chunks.onmessage = stream;
          try {
            const request = JSON.parse(String(args.request));
            request.profile_id = this.bundle.profile_id;
            const response = JSON.parse(await commands.pluginHttp(this.pluginId, revision, entry.id, request, chunks));
            // Large IPC channel messages can arrive after the invoke response.
            if (request.stream && received < response.body.length) stream(response.body.slice(received));
            result = response;
          } finally {
            if (this.requests.get(requestId) === entry) this.requests.delete(requestId);
          }
          break;
        }
        case "notes.choose":
          result = !!(await commands.notesFolder(this.pluginId, "choose"));
          break;
        case "notes.request": {
          const request = JSON.parse(String(args.request));
          const response = commands.pluginNotes(this.pluginId, revision, request);
          result = await (["search", "read", "read_document", "open"].includes(request.kind) ? response : this.trackWrite(response));
          break;
        }
        case "storage.get":
          result = await commands.pluginStorageGet(this.pluginId, revision, String(args.key ?? ""));
          if (this.bundle.tools && this.worker === worker && !String(args.key).startsWith("draft:")) this.snapshots.set(String(args.key), result as string | null);
          break;
        case "storage.set":
        case "storage.remove": {
          const key = String(args.key ?? "");
          const after = method === "storage.remove" ? null : String(args.value ?? "");
          if (key === this.draftKey && after === null) {
            await this.discardRecovery(false);
          } else if (this.bundle.tools && this.snapshots.has(key)) {
            await this.trackWrite(commands.agentRequest(JSON.stringify({
              op: "compareSet", id: this.pluginId, revision,
              value: { key, before: this.snapshots.get(key), after },
            })));
            if (worker === this.worker) this.snapshots.set(key, after);
          } else if (after === null) {
            await this.trackWrite(commands.pluginStorageRemove(this.pluginId, revision, key));
          } else {
            await this.trackWrite(commands.pluginStorageSet(this.pluginId, revision, key, after));
          }
          break;
        }
        case "storage.list":
          result = await commands.pluginStorageList(this.pluginId, revision);
          break;
        case "files.pick":
          result = await commands.pluginPickFiles(this.pluginId, revision, Boolean(args.multiple ?? true));
          break;
        case "files.open":
          await commands.pluginOpenFile(this.pluginId, revision, String(args.fileId ?? ""));
          break;
        case "files.reveal":
          await commands.pluginRevealFile(this.pluginId, revision, String(args.fileId ?? ""));
          break;
        case "files.delete":
          await commands.pluginDeleteFile(this.pluginId, revision, String(args.fileId ?? ""));
          break;
        case "clipboard.copy":
          if (!this.permissions.has("clipboard")) {
            throw new Error("Plugin does not declare the “clipboard” permission.");
          }
          if (this.latest?.sensitiveSession) {
            await commands.pluginCopyTemporary(this.pluginId, revision, String(args.text ?? ""));
          } else {
            await navigator.clipboard.writeText(String(args.text ?? ""));
          }
          if (!this.tab && args.hide && this.worker === worker) {
            await commands.hideWindow();
          }
          break;
        case "url.open":
          await this.openLink(String(args.url ?? ""));
          break;
        case "toast.show":
          this.callbacks.onToast(String(args.message ?? ""));
          break;
        case "tabs.open":
        case "tabs.create":
        case "tabs.close":
          if (!this.tab || !this.rendered) throw new Error("No active tabbed window.");
          this.tab.onAction(method, method === "tabs.open" ? String(args.documentId) : undefined);
          break;
        case "nav.pop":
          if (this.worker === worker) this.callbacks.onPop();
          break;
        case "nav.close":
          if (!this.tab) await commands.hideWindow();
          if (this.worker === worker) this.callbacks.onPop();
          break;
        default:
          throw new Error(`Unsupported plugin RPC method: ${method}`);
      }
      if (this.worker === worker) {
        this.post({ type: "rpc_result", id, ok: true, value: result });
      }
    } catch (reason) {
      if (this.worker === worker) {
        this.post({ type: "rpc_result", id, ok: false, error: errorMessage(reason) });
      }
    }
  }
}
