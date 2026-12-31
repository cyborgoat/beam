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

export class PluginSession {
  private broker?: Broker;
  private changes?: ReturnType<typeof watchChanges>;
  private pendingDocuments?: { eventId: number; documents: DataChange["documents"] };
  private promptReplies = new Map<number, (error?: string) => void>();
  private snapshots = new Map<string, string | null>();
  private checkpointId = 0;
  private checkpoints = new Map<number, (snapshot?: string, error?: string) => void>();
  private latest?: PluginView;
  get sidebar() { return this.latest?.sidebar; }
  private worker: SandboxWorker | null = null;
  private bundle: PluginBundle | null = null;
  private disposed = false;
  private mounted = false;
  private usesSearchItems = false;
  private rendered = false;
  private eventId = 0;
  private lastResponse = 0;
  private panelError?: string;
  private request = 0;
  private cancelStartup?: () => void;
  private extendedForPicker = false;
  private cancelAction?: () => void;
  private actionDeadline = 0;
  private requests = new Map<string, { revision: number; id: string }>();
  private permissions = new Set<PluginPermission>();

  private awaitStartup(timeout: number, message: string) {
    this.cancelStartup?.();
    this.cancelStartup = this.worker?.timeout(() => this.fail(message), timeout);
  }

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

  get currentView() { return this.latest; }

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
    const request = ++this.request;
    try {
      const bundle = await commands.pluginLoadBundle(this.pluginId, this.commandId);
      if (this.disposed || request !== this.request) return;

      if (this.tab && (!bundle.presentation || bundle.revision !== this.tab.revision)) {
        throw new Error(t("This plugin changed. Copy any unsaved work before closing this tab."));
      }
      const previous = this.bundle;
      const sameWorker = this.worker && previous && previous.revision === bundle.revision && previous.code === bundle.code &&
        this.permissions.size === bundle.permissions.length && bundle.permissions.every((permission) => this.permissions.has(permission));
      if (!force && sameWorker) {
        this.bundle = bundle;
        this.callbacks.onLoaded(bundle);
        // Registered commands are part of plugin settings but aren't in the preference map.
        if (this.mounted && (this.usesSearchItems || previous.profile_id !== bundle.profile_id ||
            !samePreferences(previous.preferences, bundle.preferences))) {
          this.dispatch({ type: "preferences_change", preferences: workerPreferences(bundle) });
        }
        return;
      }

      this.stopWorker();
      this.bundle = bundle;
      this.callbacks.onLoading();
      await Promise.allSettled(pendingWrites.get(this.pluginId) ?? []);
      if (this.disposed || request !== this.request) return;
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
        if (this.disposed || request !== this.request) return;
      }
      if (bundle.plugin_id === AI_CHAT_ID) {
        const { Broker } = await import("../ai/broker");
        if (this.disposed || request !== this.request) return;
        this.broker = new Broker();
      }
      const worker = new SandboxWorker(`beam-plugin-${this.pluginId}`, bundle.code, message => this.fail(message));
      this.worker = worker;
      this.awaitStartup(10_000, t("Plugin worker did not become ready."));

      worker.onmessage = (event: MessageEvent<WorkerToHostMessage>) => {
        if (this.worker !== worker) return;
        const message = event.data as { type: string; chatId?: string };
        if (this.broker && message?.type === "agent" && message.chatId && event.ports.length) {
          const { chatId } = message;
          this.broker.attach(event.ports[0], this.sideContext?.(chatId),
            run => this.callbacks.onToolRun?.(chatId, run), chatId, () =>
              this.latest?.kind === "chat" && this.latest.sessions?.items.some(item =>
                item.id === chatId && item.state === "open" && item.webSearch === true) === true);
          return;
        }
        this.handleWorkerMessage(event.data);
      };
    } catch (reason) {
      if (!this.disposed && request === this.request) this.fail(errorMessage(reason));
    }
  }

  dispatch(event: PluginEvent, promptReply?: (error?: string) => void): number | undefined {
    // The SDK serializes events behind mount. Don't lose a commit that lands
    // after the initial storage read but before the worker's first render.
    if (!this.rendered && !(this.mounted && ["agent_data_change", "workspace_change", "preferences_change"].includes(event.type))) return undefined;
    const eventId = ++this.eventId;
    if (promptReply) this.promptReplies.set(eventId, promptReply);
    // Repeated typing must not keep a wedged worker alive indefinitely.
    if (this.rendered && !this.cancelAction) this.awaitAction();
    this.post({ type: "event", event, eventId });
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

  async openPanel(snapshot?: string) {
    this.panelError = undefined;
    this.dispatch({ type: "panel_open", snapshot });
    await this.checkpoint();
    if (this.panelError) throw new Error(this.panelError);
  }

  private choosingFolder = false;

  async prepareWorkspaceSwitch() {
    // A sidebar action can itself be awaiting the switch RPC. Its previous
    // edits are already rendered, so do not queue a checkpoint behind it.
    try { await this.draftWrite; }
    catch (error) {
      const recovery = this.latest?.recovery;
      if (!recovery || recovery.key !== this.draftKey) throw error;
      await this.draft(recovery.key, recovery.value);
    }
    if (!this.choosingFolder) await this.checkpoint();
    else if (this.draftKey) await this.draft(this.draftKey, null);
    if (this.latest?.tab?.dirty && (!this.draftKey || !this.latest.tab.resumeArgument)) {
      throw Error(t("Save your changes before switching folders."));
    }
    return this.latest?.tab;
  }

  private draftKey?: string;
  private draftWrite: Promise<void> = Promise.resolve();

  // Serialize stage, transfer and release, including worker replacements.
  private draft(key: string, value: string | null, release = false) {
    const revision = this.bundle!.revision;
    this.draftWrite = this.trackWrite(this.draftWrite.catch(() => {}).then(() =>
      commands.pluginDraft(this.pluginId, revision, key, value, release)).then(() => {}));
    void this.draftWrite.catch(() => this.callbacks.onToast(t("Could not save a recovery copy. Save your work before closing.")));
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
    const worker = this.worker;
    if (!worker || !this.rendered || (exportState && this.latest?.sensitiveSession)) throw new Error(t("The editor is unavailable."));
    const id = ++this.checkpointId;
    const snapshot = await new Promise<string | undefined>((resolve, reject) => {
      const cancel = worker.timeout(() => this.checkpoints.get(id)?.(undefined, t("The editor is busy. Try again.")), 35000);
      this.checkpoints.set(id, (value, error) => {
        cancel();
        this.checkpoints.delete(id);
        if (error || (exportState && value === undefined)) reject(new Error(error || t("Missing editor state.")));
        else resolve(value);
      });
      this.post({ type: "checkpoint", id, exportState });
    });
    await Promise.all(pendingWrites.get(this.pluginId) ?? []);
    if (this.worker !== worker) throw new Error(t("The editor was interrupted."));
    if (this.draftKey) await this.draft(this.draftKey, null);
    if (this.worker !== worker) throw new Error(t("The editor was interrupted."));
    return { snapshot, tab: this.latest?.tab };
  }

  private awaitAction(method?: RpcMethod) {
    const timeout = rpcTimeoutMs(method) + 5_000;
    const deadline = Date.now() + timeout;
    if (deadline <= this.actionDeadline) return;
    this.cancelAction?.();
    this.actionDeadline = deadline;
    this.cancelAction = this.worker?.timeout(() => {
      this.fail(t("The plugin stopped responding. Check whether your last action completed before trying again."));
    }, timeout);
  }

  private clearActionTimer() {
    this.cancelAction?.();
    this.cancelAction = undefined;
    this.actionDeadline = 0;
  }

  // Cancel unapproved actions immediately, then flush the inline history record.
  async finishChat() {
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
    this.changes?.stop();
    this.changes = undefined;
    this.pendingDocuments = undefined;
    for (const reply of this.promptReplies.values()) reply(t("The editor was interrupted."));
    this.promptReplies.clear();
    this.releaseDraft();
    this.broker?.dispose();
    this.broker = undefined;
    this.snapshots.clear();
    for (const { revision, id } of this.requests.values()) {
      void commands.pluginCancelHttp(this.pluginId, revision, id).catch(() => {});
    }
    this.requests.clear();
    for (const finish of this.checkpoints.values()) finish(undefined, t("The editor was interrupted."));
    this.latest = undefined;
    this.clearActionTimer();
    this.eventId = this.lastResponse = 0;
    this.mounted = false;
    this.usesSearchItems = false;
    this.extendedForPicker = false;
    this.rendered = false;
    this.cancelStartup?.();
    this.cancelStartup = undefined;
    this.worker?.close();
    this.worker = null;
  }

  private post(message: HostToWorkerMessage): void {
    this.worker?.post(message);
  }

  private handleWorkerMessage(message: WorkerToHostMessage): void {
    const diagnostic = message?.type === "render" ? message.view : undefined;
    if (!validMessage(message)) {
      if ((message as { type?: string })?.type === "ready") {
        this.fail(t("Unsupported plugin protocol. Update the plugin and try again."));
        return;
      }
      this.fail(diagnostic ? viewError(diagnostic) : t("Plugin sent an unreadable message."));
      return;
    }
    if (message.type === "checkpoint") {
      this.checkpoints.get(message.id)?.(message.snapshot, message.error);
      return;
    }
    if (message.type === "ready") {
      if (this.mounted) return this.fail(t("Plugin sent a second ready message."));
      this.mounted = true;
      // Leave time for the SDK to report a timed-out request before terminating it.
      this.awaitStartup(rpcTimeoutMs() + 5_000, t("Plugin did not finish initializing."));
      this.post({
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
      if (message.eventId <= this.lastResponse || message.eventId > this.eventId) return;
      this.lastResponse = message.eventId;
      if (this.pendingDocuments && message.eventId >= this.pendingDocuments.eventId) this.pendingDocuments = undefined;
      if (this.lastResponse === this.eventId) this.clearActionTimer();
      else this.awaitAction();
      const reply = this.promptReplies.get(message.eventId);
      if (reply) {
        this.promptReplies.delete(message.eventId);
        reply(message.type === "error" ? message.message : undefined);
        if (message.type === "error") return;
      }
    }
    if (message.type === "render") {
      if (!this.mounted || (message.view.privateSession &&
          (!this.bundle?.presentation || this.tab || this.settings || this.sideContext))) {
        this.fail(t("Plugin sent an unsupported view."));
        return;
      }
      const recovery = message.view.recovery;
      if (recovery?.key !== this.draftKey) this.releaseDraft();
      if (recovery && this.permissions.has("storage") && !message.view.sensitiveSession &&
          (recovery.key !== this.latest?.recovery?.key || recovery.value !== this.latest.recovery.value)) {
        this.draftKey = recovery.key;
        void this.draft(recovery.key, recovery.value);
      }
      if (!this.rendered && this.eventId > this.lastResponse) this.awaitAction();
      this.rendered = true;
      if (message.reuseSidebar === true) message.view.sidebar = this.latest?.sidebar;
      this.latest = message.view;
      if (this.tab) this.tab.snapshot = undefined;
      this.cancelStartup?.();
      if (this.broker && message.view.kind === "chat" && message.view.sessions) {
        this.broker.retain(new Set(message.view.sessions.items.filter(item => item.state === "open").map(item => item.id)));
      }
      this.callbacks.onRender(message.view, message.eventId);
      return;
    }

    if (message.type === "error") {
      const error = typeof message.message === "string" ? message.message : t("Plugin failed.");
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
    const settled = () => {
      writes.delete(write);
      if (writes.size === 0) pendingWrites.delete(this.pluginId);
    };
    void write.then(settled, settled);
    return write;
  }

  private async handleRpc(worker: SandboxWorker, id: number, method: RpcMethod, params: unknown): Promise<void> {
    if (!this.bundle || worker !== this.worker) return;
    const revision = this.bundle.revision;
    try {
      const args = validateRpc(method, params, this.permissions);
      if (this.cancelAction && rpcTimeoutMs(method) > rpcTimeoutMs()) {
        this.awaitAction(method);
      }
      if (!this.rendered && !this.extendedForPicker && (method === "files.pick" || method === "workspace.choose")) {
        // A single extension per mount keeps repeated requests bounded.
        this.extendedForPicker = true;
        this.awaitStartup(rpcTimeoutMs(method) + 5_000, t("Plugin did not finish choosing files."));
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
          if (this.requests.has(requestId) || this.requests.size >= 4) throw new Error(t("Too many active requests."));
          const request = JSON.parse(String(args.request));
          request.profile_id = this.bundle.profile_id;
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
            const response = JSON.parse(await commands.pluginHttp(this.pluginId, revision, entry.id, request, chunks));
            // Large IPC channel messages can arrive after the invoke response.
            if (request.stream && received < response.body.length) stream(response.body.slice(received));
            result = response;
          } finally {
            if (this.requests.get(requestId) === entry) this.requests.delete(requestId);
          }
          break;
        }
        case "workspace.manage":
        case "workspace.choose": {
          if (method === "workspace.manage" && !this.bundle.multiple_workspaces) throw Error("Workspace switching unavailable.");
          const action = method === "workspace.choose" ? "choose" : String(args.action);
          const metadata = action === "choices" || action === "configured";
          if (!metadata && action !== "choose" && !/^(activate|reveal):[a-f0-9]{64}$/.test(action)
              && !action.startsWith("create:")) throw Error("Invalid workspace operation.");
          this.choosingFolder = !metadata;
          try {
            const value = await commands.workspaceFolder(this.pluginId, action);
            // Only metadata is worker-safe. Never return a native path.
            result = metadata ? value : method === "workspace.choose" ? !!value : null;
          } finally { this.choosingFolder = false; }
          break;
        }
        case "workspace.folder":
        case "workspace.request": {
          const request = JSON.parse(String(args.request));
          const dialog = request.kind === "rename_folder" || request.kind === "trash_folder";
          if (dialog !== (method === "workspace.folder")) throw Error("Invalid workspace operation.");
          const reading = ["search", "read_bytes", "read_document", "open", "reveal_folder"].includes(request.kind);
          if (!reading && !this.permissions.has("workspace:write")) throw Error("Missing workspace:write permission.");
          const index = this.tab?.index;
          if (index && request.kind === "search" && request.query === "" && !request.refresh) {
            result = await index.read();
            break;
          }
          const response = commands.pluginWorkspace(this.pluginId, revision, request);
          const writing = !reading;
          result = await (writing ? this.trackWrite(response) : response);
          if (writing || request.refresh) index?.invalidate();
          break;
        }
        case "search.items":
          this.usesSearchItems = true;
          result = await this.trackWrite(commands.pluginSearchItems(this.pluginId, revision, String(args.change)));
          break;
        case "storage.get":
          result = await commands.pluginStorageGet(this.pluginId, revision, String(args.key ?? ""));
          if (this.worker === worker && this.bundle.tools && !String(args.key).startsWith("draft:")) this.snapshots.set(String(args.key), result as string | null);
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
          await commands.pluginCopy(this.pluginId, revision, String(args.text ?? ""), Boolean(this.latest?.sensitiveSession));
          if (!this.settings && !this.tab && args.hide && this.worker === worker) {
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
          if (!this.tab || !this.rendered) throw new Error(t("No active tabbed window."));
          this.tab.onAction(method, method === "tabs.open" ? String(args.documentId) : method === "tabs.create" ? String(args.argument) : undefined);
          break;
        case "nav.pop":
          if (this.worker === worker) this.callbacks.onPop();
          break;
        case "nav.close":
          if (!this.settings && !this.tab) await commands.hideWindow();
          if (this.worker === worker) this.callbacks.onPop();
          break;
        default:
          throw new Error(t("Unsupported plugin RPC method: {0}", method));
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
