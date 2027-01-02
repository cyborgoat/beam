import { locale, t } from "../i18n.ts";
import type { LaunchArgument } from "../launcherActivation";
import { AI_CHAT_ID } from "../ai/access";
import { mergeDocuments, watchChanges, type DataChange } from "../ai/dataChanges";
import type { Broker, Inverse, SideContext, ToolRun } from "../ai/broker";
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

import type { WorkspaceIndex } from "./workspace";
import { SandboxWorker } from "./sandbox";

export interface TabMount {
  presentation: "tab" | "picker";
  revision: number;
  documentId?: string;
  openDocuments?: string[];
  index?: WorkspaceIndex;
  snapshot?: string;
  onAction: (action: "tabs.open" | "tabs.create" | "tabs.close", documentId?: string) => void;
}

export interface PluginSessionCallbacks {
  onDataChange?: (change: DataChange, eventId: number) => void;
  onToolRun?: (chatId: string, run?: ToolRun) => void;
  onRender: (view: PluginView, eventId?: number) => void;
  onToast: (message: string) => void;
  onError: (message: string, fatal: boolean, eventId?: number) => void;
  onPop: () => void;
  onLoading: () => void;
  onLoaded: (bundle: PluginBundle) => void;
}

// API v1 features shared by every command. Only the remaining capabilities
// depend on the current surface, plugin metadata or privileged host services.
const standardCapabilities = [
  "icons", "markdown", "code", "detailStatus", "split", "editor", "sidebar", "sidebarConfirmation", "tags",
  "document", "composer", "preferredHeight", "suggestions", "colorField", "listControls", "formOutputs",
  "trackSelection", "chat", "transform", "grid", "calendar", "table", "viewControls", "viewStatus",
  "timeFields", "choiceFields", "compactViews", "reminders", "checklist", "calendarAgenda", "draftRecovery",
  "batchActions", "navigation", "canGoBack", "http", "networkEndpoint", "chatActivity", "chatSessions",
  "calendarRead", "managedImages", "sortControl", "sectionDisclosure", "enterSubmit",
];

const pendingWrites = new Map<string, Set<Promise<unknown>>>();

// A stable opaque id lets a worker separate local state even for identical endpoints.
function workerPreferences(bundle: PluginBundle) {
  return bundle.profile_id ? { ...bundle.preferences, "network.profileId": bundle.profile_id } : bundle.preferences;
}

function samePreferences(left: Record<string, string>, right: Record<string, string>) {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

// Keep request state with its sender. Closing the sandbox silences late replies.
class CommandWorker extends SandboxWorker<HostToWorkerMessage> {
  view?: PluginView;
  mounted = false;
  usesSearchItems = false;
  extendedForPicker = false;
  folderDialogs = 0;
  eventId = 0;
  lastResponse = 0;
  checkpointId = 0;
  replies = new Map<number, (error?: string) => void>();
  checkpoints = new Map<number, (snapshot?: string, error?: string) => void>();
  snapshots = new Map<string, string | null>();
  requests = new Map<string, string>();
  private cancelWait?: () => void;
  private deadline = 0;

  wait(ms: number, message: string) {
    this.cancelWait?.();
    this.deadline = Date.now() + ms;
    this.cancelWait = this.timeout(() => this.fail(message), ms);
  }

  // Only progress or a slower native operation can extend the action deadline.
  awaitResponse(method?: RpcMethod) {
    const ms = rpcTimeoutMs(method) + 5_000;
    if (this.lastResponse === this.eventId) {
      this.cancelWait?.();
      this.deadline = 0;
    } else if (!this.view || Date.now() + ms > this.deadline) {
      this.wait(ms, t("The plugin stopped responding. Check whether your last action completed before trying again."));
    }
  }
}

export class PluginSession {
  private worker?: CommandWorker;
  private broker?: Broker;
  private changes?: ReturnType<typeof watchChanges>;
  private pendingDocuments?: { eventId: number; documents: DataChange["documents"] };
  private bundle?: PluginBundle;
  private permissions = new Set<PluginPermission>();
  private disposed = false;
  private request = 0;

  constructor(
    public readonly pluginId: string,
    public readonly commandId: string,
    private readonly argument: LaunchArgument,
    protected callbacks: PluginSessionCallbacks,
    private readonly tab?: TabMount,
    private readonly sideContext?: (chatId: string) => SideContext,
    private readonly settings = false,
    private readonly widgetSelections?: Record<string, string[]>,
  ) {}

  get currentView() { return this.worker?.view; }
  get sidebar() { return this.currentView?.sidebar; }

  bind(callbacks: PluginSessionCallbacks) {
    const previous = this.callbacks;
    this.callbacks = callbacks;
    return previous;
  }

  restartPrivate() {
    this.stopWorker();
    void this.refresh(true);
  }

  async refresh(force = false): Promise<void> {
    if (this.disposed) return;
    const request = ++this.request;
    const current = () => request === this.request;
    try {
      const bundle = await commands.pluginLoadBundle(this.pluginId, this.commandId);
      if (!current()) return;

      if (this.tab && (!bundle.presentation || bundle.revision !== this.tab.revision))
        throw Error(t("This plugin changed. Copy any unsaved work before closing this tab."));
      const previous = this.bundle;
      if (!force && this.worker && previous?.revision === bundle.revision && previous.code === bundle.code &&
          this.permissions.size === bundle.permissions.length && bundle.permissions.every(p => this.permissions.has(p))) {
        this.bundle = bundle;
        this.callbacks.onLoaded(bundle);
        // Registered commands are part of plugin settings but aren't in the preference map.
        if (this.worker?.mounted && (this.worker.usesSearchItems || previous.profile_id !== bundle.profile_id ||
            !samePreferences(previous.preferences, bundle.preferences))) {
          this.dispatch({ type: "preferences_change", preferences: workerPreferences(bundle) });
        }
        return;
      }

      this.stopWorker();
      this.bundle = bundle;
      this.callbacks.onLoading();
      await Promise.allSettled(pendingWrites.get(this.pluginId) ?? []);
      if (!current()) return;
      this.draftWrite = Promise.resolve(null);
      this.permissions = new Set(bundle.permissions);
      this.callbacks.onLoaded(bundle);

      // Subscribe before mount can take its initial snapshot. A change before
      // mount is included in that read. Later events queue behind it in the SDK.
      const workspace = this.permissions.has("workspace:read");
      if (bundle.multiple_workspaces || (!this.settings && (bundle.tools || bundle.has_widgets || workspace))) {
        const receive = (change: DataChange) => {
          const documents = mergeDocuments(this.pendingDocuments?.documents, change.documents);
          const eventId = this.dispatch({ type: "agent_data_change", documents,
            ...(change.folder && workspace ? { folder: change.folder } : {}),
            affectedIds: change.affectedIds, changeType: change.changeType });
          if (eventId === undefined) return;
          this.pendingDocuments = { documents, eventId };
          this.callbacks.onDataChange?.(change, eventId);
        };
        const changed = () => this.dispatch({ type: "workspace_change" });
        this.changes = workspace && this.tab?.index
          ? this.tab.index.watch(receive, changed)
          : watchChanges(this.pluginId, bundle.revision, receive, workspace ? changed : undefined);
        await this.changes.ready;
        if (!current()) return;
      }
      if (bundle.plugin_id === AI_CHAT_ID) {
        const { Broker } = await import("../ai/broker");
        if (!current()) return;
        this.broker = new Broker();
      }
      const worker = new CommandWorker(`beam-plugin-${this.pluginId}`, bundle.code, message => this.fail(message));
      this.worker = worker;
      worker.wait(10_000, t("Plugin worker did not become ready."));

      worker.onmessage = (event: MessageEvent<WorkerToHostMessage>) => {
        if (this.worker !== worker) return;
        const message = event.data as { type: string; chatId?: string };
        if (this.broker && message?.type === "agent" && message.chatId && event.ports.length) {
          const { chatId } = message;
          this.broker.attach(event.ports[0], this.sideContext?.(chatId),
            run => { if (worker === this.worker) this.callbacks.onToolRun?.(chatId, run); }, chatId, () =>
              worker.view?.kind === "chat" && worker.view.sessions?.items.some(item =>
                item.id === chatId && item.state === "open" && item.webSearch === true) === true);
          return;
        }
        this.handleWorkerMessage(worker, event.data);
      };
    } catch (reason) {
      if (current()) this.fail(errorMessage(reason));
    }
  }

  dispatch(event: PluginEvent, promptReply?: (error?: string) => void): number | undefined {
    // The SDK serializes events behind mount. Don't lose a commit that lands
    // after the initial storage read but before the worker's first render.
    const worker = this.worker;
    if (!worker?.mounted || (!worker.view && !["agent_data_change", "workspace_change", "preferences_change"].includes(event.type))) return;
    const eventId = ++worker.eventId;
    if (promptReply) worker.replies.set(eventId, promptReply);
    if (worker.view && eventId === worker.lastResponse + 1) worker.awaitResponse();
    worker.post({ type: "event", event, eventId });
    return eventId;
  }

  undoBatch(chatId: string) { return this.broker?.undoBatch(chatId); }

  restoreUndo(chatId: string, batch: Inverse[]) { this.broker?.restoreUndo(chatId, batch); }

  undoAction(chatId: string) {
    return this.broker?.undoAction(chatId, this.sideContext?.(chatId)?.excluded);
  }

  discardUndo(chatId?: string) {
    if (chatId) this.broker?.forget(chatId);
    else this.broker?.retain();
  }

  async mentionPage(chatId: string, signal: AbortSignal, pluginId: string,
    request: import("@beam/plugin-sdk").MentionPageRequest | { ids: string[] }) {
    if (!this.broker) throw Error("Chat unavailable");
    const { mentionPage } = await import("../ai/broker");
    return mentionPage(signal, this.sideContext?.(chatId), pluginId, request);
  }

  async mentionCatalog(chatId: string, signal: AbortSignal, actions?: string[]) {
    if (!this.broker) return [];
    const { mentionCatalog } = await import("../ai/broker");
    return mentionCatalog(signal, this.sideContext?.(chatId), actions);
  }

  private recovery?: PluginView["recovery"];
  private draftWrite = Promise.resolve<null>(null);

  private guardEditor() {
    const { worker, recovery } = this;
    const tab = worker?.view?.tab;
    return () => {
      const current = this.currentView?.tab;
      if (!worker || worker !== this.worker || recovery !== this.recovery || tab?.documentId !== current?.documentId ||
          tab?.dirty !== current?.dirty || (tab?.dirty && !recovery && tab !== current))
        throw Error(t("The editor was interrupted."));
    };
  }

  private async flushDraft(check: () => void) {
    try { await this.draftWrite; }
    catch (error) {
      check();
      if (!this.recovery) throw error;
      await this.draft("stage");
    }
    check();
    await this.draft("flush");
    check();
  }

  async prepareWorkspaceSwitch() {
    // A sidebar action can itself be awaiting the switch RPC. Its previous
    // edits are already rendered, so do not queue a checkpoint behind it.
    if (this.worker?.folderDialogs) await this.flushDraft(this.guardEditor());
    else await this.checkpoint();
    const tab = this.currentView?.tab;
    if (tab?.dirty && (!this.recovery || !tab.resumeArgument)) throw Error(t("Save your changes before switching folders."));
    return tab;
  }

  // A new edit must follow any removal already sent to the host, even for the same key.
  private queueDraft(write: () => Promise<null>) {
    this.draftWrite = this.trackWrite(this.draftWrite.then(write, write));
    return this.draftWrite;
  }

  private draft(action: "stage" | "flush" | "release") {
    if (!this.recovery) return;
    const { key, value } = this.recovery;
    const worker = this.worker;
    const revision = this.bundle!.revision;
    if (action === "release") this.recovery = undefined;
    const write = this.queueDraft(() => commands.pluginDraft(this.pluginId, revision, key,
      action === "stage" ? value : null, action === "release"));
    void write.catch(() => {
      if (worker && worker === this.worker) this.callbacks.onToast(t("Could not save a recovery copy. Save your work before closing."));
    });
    return write;
  }

  async discardRecovery(notify = true) {
    const { recovery, bundle } = this;
    if (!recovery || !bundle) return;
    const check = this.guardEditor();
    await this.queueDraft(() => {
      check();
      return commands.pluginStorageRemove(this.pluginId, bundle.revision, recovery.key);
    });
    check();
    this.recovery = undefined;
    if (!notify) return;
    const result = await this.checkpoint({ type: "draft_discard", key: recovery.key });
    if (this.recovery) throw Error(t("The editor was interrupted."));
    return result.check;
  }

  // The SDK processes checkpoints after preceding events. An event error still
  // permits a checkpoint reply, so require that event's own acknowledgement.
  async checkpoint(action?: PluginEvent | "transfer") {
    const worker = this.worker;
    const exportState = action === "transfer";
    if (!worker?.view || (exportState && worker.view.sensitiveSession)) throw Error(t("The editor is unavailable."));
    const id = ++worker.checkpointId;
    const result = await new Promise<{ snapshot?: string; check: () => void }>((resolve, reject) => {
      let failure: string | undefined;
      const cancel = worker.timeout(() => worker.checkpoints.get(id)?.(undefined, t("The editor is busy. Try again.")), 35000);
      worker.checkpoints.set(id, (value, error) => {
        cancel();
        worker.checkpoints.delete(id);
        if (error !== undefined || failure !== undefined || (exportState && value === undefined))
          reject(Error(error ?? failure ?? t("Missing editor state.")));
        else resolve({ snapshot: value, check: this.guardEditor() });
      });
      if (action && !exportState) {
        failure = t("The editor was interrupted.");
        this.dispatch(action, error => { failure = error; });
      }
      worker.post({ type: "checkpoint", id, exportState });
    });
    await Promise.all(pendingWrites.get(this.pluginId) ?? []);
    if (this.recovery) await this.flushDraft(result.check);
    result.check();
    return { ...result, tab: worker.view.tab };
  }

  // Cancel unapproved actions immediately, then flush the inline history record.
  async finishChat() {
    this.broker?.dispose();
    if (this.currentView) await this.checkpoint({ type: "panel_close" }).catch(() => {});
    this.terminate();
  }

  terminate(): void {
    this.disposed = true;
    this.request++;
    this.stopWorker();
  }

  private fail(message: string) {
    this.stopWorker();
    this.callbacks.onError(message, true);
  }

  private stopWorker() {
    this.changes?.stop();
    this.changes = undefined;
    this.pendingDocuments = undefined;
    const worker = this.worker;
    void this.draft("release");
    this.worker = undefined;
    this.broker?.dispose();
    this.broker = undefined;
    if (!worker) return;
    worker.close();
    worker.view = undefined;
    worker.snapshots.clear();
    for (const id of worker.requests.values()) void commands.pluginCancelHttp(this.pluginId, this.bundle!.revision, id).catch(() => {});
    const error = t("The editor was interrupted.");
    for (const reply of worker.replies.values()) reply(error);
    for (const finish of worker.checkpoints.values()) finish(undefined, error);
  }

  private handleWorkerMessage(worker: CommandWorker, message: WorkerToHostMessage): void {
    const diagnostic = message?.type === "render" ? message.view : undefined;
    if (!validMessage(message)) {
      return this.fail((message as { type?: string })?.type === "ready"
        ? t("Unsupported plugin protocol. Update the plugin and try again.")
        : diagnostic ? viewError(diagnostic) : t("Plugin sent an unreadable message."));
    }
    if (message.type === "checkpoint") return worker.checkpoints.get(message.id)?.(message.snapshot, message.error);
    if (message.type === "ready") {
      if (worker.mounted) return this.fail(t("Plugin sent a second ready message."));
      worker.mounted = true;
      // Leave time for the SDK to report a timed-out request before terminating it.
      worker.wait(rpcTimeoutMs() + 5_000, t("Plugin did not finish initializing."));
      worker.post({
        type: "mount", locale,
        presentation: this.settings ? "settings" : this.tab?.presentation ?? "inline",
        documentId: this.tab?.documentId,
        openDocuments: this.tab?.openDocuments,
        snapshot: this.tab?.snapshot,
        capabilities: [
          ...standardCapabilities,
          ...(this.permissions.has("workspace:read") ? ["workspace", "markdownImages"] : []),
          ...(this.bundle?.multiple_workspaces ? ["workspaceSwitching"] : []),
          ...(this.broker ? ["agent"] : []),
          ...(!this.tab && !this.settings && !this.sideContext && this.bundle?.presentation ? ["privateSession"] : []),
          ...(!this.tab && !this.settings ? ["maskedFields", "sensitiveSession", "temporaryClipboard", "passwordGenerator", "screenColor"] : []),
          ...(this.bundle?.presentation ? ["standaloneWindow", "chatPanel"] : []),
        ],
        commandId: this.commandId,
        argument: typeof this.argument === "function" ? this.argument() : this.argument,
        // An opening snapshot, never written to plugin settings. A reserved key
        // also works with workers bundled against earlier v1 SDKs.
        preferences: {
          ...(this.bundle ? workerPreferences(this.bundle) : {}),
          ...(this.widgetSelections && { "widget.selections": JSON.stringify(this.widgetSelections) }),
        },
      });
      return;
    }

    if ((message.type === "render" || message.type === "error") && message.eventId !== undefined) {
      if (message.eventId <= worker.lastResponse || message.eventId > worker.eventId) return;
      worker.lastResponse = message.eventId;
      if (this.pendingDocuments && message.eventId >= this.pendingDocuments.eventId) this.pendingDocuments = undefined;
      if (worker.view) worker.awaitResponse();
      for (const [id, reply] of worker.replies) {
        if (id > message.eventId) break;
        worker.replies.delete(id);
        const skipped = id < message.eventId;
        reply(skipped ? t("The editor was interrupted.") : message.type === "error" ? message.message : undefined);
        if (worker !== this.worker || (!skipped && message.type === "error")) return;
      }
    }
    if (message.type === "render") {
      if (!worker.mounted || (message.view.privateSession &&
          (!this.bundle?.presentation || this.tab || this.settings || this.sideContext)))
        return this.fail(t("Plugin sent an unsupported view."));
      const recovery = message.view.recovery;
      if (recovery?.key !== this.recovery?.key) void this.draft("release");
      if (recovery && this.permissions.has("storage") && !message.view.sensitiveSession &&
          (recovery.key !== worker.view?.recovery?.key || recovery.value !== worker.view.recovery.value)) {
        this.recovery = recovery;
        void this.draft("stage");
      }
      if (!worker.view) worker.awaitResponse();
      if (message.reuseSidebar === true) message.view.sidebar = worker.view?.sidebar;
      worker.view = message.view;
      if (this.tab) this.tab.snapshot = undefined;
      if (this.broker && message.view.kind === "chat" && message.view.sessions) {
        this.broker.retain(new Set(message.view.sessions.items.filter(item => item.state === "open").map(item => item.id)));
      }
      this.callbacks.onRender(message.view, message.eventId);
      return;
    }

    if (message.type === "error") {
      if (worker.view) this.callbacks.onError(message.message, false, message.eventId);
      else this.fail(message.message);
    } else if (message.type === "rpc" && worker.mounted) {
      void this.handleRpc(worker, message.id, message.method, message.params);
    }
  }

  async thumbnail(fileId: string) {
    if (!this.bundle || !this.permissions.has("files:open")) throw new Error(t("Missing files:open permission."));
    return commands.pluginResource(this.pluginId, this.bundle.revision, fileId, "thumbnail");
  }

  async openLink(url: string) {
    if (!this.bundle || !this.permissions.has("open_url")) throw new Error(t("Plugin requires open_url permission."));
    await commands.pluginOpenUrl(this.pluginId, this.bundle.revision, url);
  }

  private trackWrite<T>(write: Promise<T>): Promise<T> {
    const writes = pendingWrites.get(this.pluginId) ?? new Set<Promise<unknown>>();
    pendingWrites.set(this.pluginId, writes);
    writes.add(write);
    return write.finally(() => {
      writes.delete(write);
      if (!writes.size) pendingWrites.delete(this.pluginId);
    });
  }

  private async handleRpc(worker: CommandWorker, id: number, method: RpcMethod, params: unknown): Promise<void> {
    const { pluginId } = this;
    const { revision, profile_id, multiple_workspaces, tools } = this.bundle!;
    const reply = (value?: unknown) => worker.post({ type: "rpc_result", id, ok: true, value });
    try {
      const args = validateRpc(method, params, this.permissions);
      if (worker.view && worker.eventId > worker.lastResponse && rpcTimeoutMs(method) > rpcTimeoutMs()) worker.awaitResponse(method);
      if (!worker.view && !worker.extendedForPicker && (method === "files.pick" || method === "workspace.choose")) {
        // A single extension per mount keeps repeated requests bounded.
        worker.extendedForPicker = true;
        worker.wait(rpcTimeoutMs(method) + 5_000, t("Plugin did not finish choosing files."));
      }
      switch (method) {
        case "calendar.read":
          return reply(await commands.pluginResource(pluginId, revision, String(args.fileId), "calendar"));
        case "http.cancel": {
          const active = worker.requests.get(String(args.requestId));
          if (active) await commands.pluginCancelHttp(pluginId, revision, active);
          return reply();
        }
        case "http.request": {
          const requestId = String(args.requestId);
          if (worker.requests.has(requestId) || worker.requests.size >= 4) throw new Error(t("Too many active requests."));
          const request = JSON.parse(String(args.request));
          request.profile_id = profile_id;
          const entry = crypto.randomUUID();
          worker.requests.set(requestId, entry);
          const chunks = new Channel<string>();
          let received = 0;
          const stream = (text: string) => {
            if (worker.requests.get(requestId) !== entry) return;
            received += text.length;
            worker.post({ type: "http_chunk", requestId, text });
          };
          chunks.onmessage = stream;
          try {
            const response = JSON.parse(await commands.pluginHttp(pluginId, revision, entry, request, chunks));
            // Large IPC channel messages can arrive after the invoke response.
            if (request.stream && received < response.body.length) stream(response.body.slice(received));
            return reply(response);
          } finally {
            worker.requests.delete(requestId);
          }
        }
        case "workspace.manage":
        case "workspace.choose": {
          if (method === "workspace.manage" && !multiple_workspaces) throw Error("Workspace switching unavailable.");
          const action = method === "workspace.choose" ? "choose" : String(args.action);
          const metadata = action === "choices" || action === "configured";
          if (!metadata && action !== "choose" && !/^(activate|reveal):[a-f0-9]{64}$/.test(action)
              && !action.startsWith("create:")) throw Error("Invalid workspace operation.");
          if (!metadata) worker.folderDialogs++;
          try {
            const value = await commands.workspaceFolder(pluginId, action);
            // Only metadata is worker-safe. Never return a native path.
            return reply(metadata ? value : method === "workspace.choose" ? !!value : null);
          } finally { if (!metadata) worker.folderDialogs--; }
        }
        case "workspace.folder":
        case "workspace.request": {
          const request = JSON.parse(String(args.request));
          const dialog = request.kind === "rename_folder" || request.kind === "trash_folder";
          if (dialog !== (method === "workspace.folder")) throw Error("Invalid workspace operation.");
          const reading = ["search", "read_bytes", "read_document", "open", "reveal_folder"].includes(request.kind);
          if (!reading && !this.permissions.has("workspace:write")) throw Error("Missing workspace:write permission.");
          const index = this.tab?.index;
          if (index && request.kind === "search" && request.query === "" && !request.refresh) return reply(await index.read());
          const response = commands.pluginWorkspace(pluginId, revision, request);
          const value = await (reading ? response : this.trackWrite(response));
          if (!reading || request.refresh) index?.invalidate();
          return reply(value);
        }
        case "search.items":
          worker.usesSearchItems = true;
          return reply(await this.trackWrite(commands.pluginSearchItems(pluginId, revision, String(args.change))));
        case "storage.get": {
          const key = String(args.key);
          const value = await commands.pluginStorageGet(pluginId, revision, key);
          if (tools && !key.startsWith("draft:")) worker.snapshots.set(key, value);
          return reply(value);
        }
        case "storage.set":
        case "storage.remove": {
          const key = String(args.key);
          const after = method === "storage.remove" ? null : String(args.value);
          if (key === this.recovery?.key && after === null) {
            await this.discardRecovery(false);
          } else if (tools && worker.snapshots.has(key)) {
            await this.trackWrite(commands.agentRequest(JSON.stringify({
              op: "compareSet", id: pluginId, revision,
              value: { key, before: worker.snapshots.get(key), after },
            })));
            worker.snapshots.set(key, after);
          } else if (after === null) {
            await this.trackWrite(commands.pluginStorageRemove(pluginId, revision, key));
          } else {
            await this.trackWrite(commands.pluginStorageSet(pluginId, revision, key, after));
          }
          break;
        }
        case "storage.list":
          return reply(await commands.pluginStorageList(pluginId, revision));
        case "files.pick":
          return reply(await commands.pluginPickFiles(pluginId, revision, Boolean(args.multiple ?? true)));
        case "files.open":
        case "files.reveal":
        case "files.delete": {
          const file = method === "files.open" ? commands.pluginOpenFile
            : method === "files.reveal" ? commands.pluginRevealFile : commands.pluginDeleteFile;
          await file(pluginId, revision, String(args.fileId));
          break;
        }
        case "clipboard.copy":
          await commands.pluginCopy(pluginId, revision, String(args.text), Boolean(worker.view?.sensitiveSession));
          if (!this.settings && !this.tab && args.hide && worker === this.worker) await commands.hideWindow();
          break;
        case "url.open":
          await this.openLink(String(args.url));
          break;
        case "toast.show":
          this.callbacks.onToast(String(args.message));
          break;
        case "tabs.open":
        case "tabs.create":
        case "tabs.close":
          if (!this.tab || !worker.view) throw new Error(t("No active tabbed window."));
          this.tab.onAction(method, method === "tabs.open" ? String(args.documentId) : method === "tabs.create" ? String(args.argument) : undefined);
          break;
        case "nav.pop":
        case "nav.close":
          if (method === "nav.close" && !this.settings && !this.tab) await commands.hideWindow();
          if (this.worker === worker) this.callbacks.onPop();
          break;
        default:
          throw new Error(t("Unsupported plugin RPC method: {0}", method));
      }
      reply();
    } catch (reason) {
      worker.post({ type: "rpc_result", id, ok: false, error: errorMessage(reason) });
    }
  }
}
