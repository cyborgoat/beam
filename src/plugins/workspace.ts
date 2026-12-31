import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { errorMessage } from "../preferences-client";
import { watchChanges, type DataChange } from "../ai/dataChanges";
import { commands } from "../bindings";

// One native subscription and one unfiltered metadata read per editor window.
// Bodies and recovery records stay in the worker that owns the document.
export class WorkspaceIndex {
  private pending?: Promise<string>;
  private refresh = false;
  private changes?: ReturnType<typeof watchChanges>;
  private subscribers = new Set<{ change: (event: DataChange) => void; refreshView: () => void }>();
  constructor(readonly pluginId: string, readonly revision: number, readonly workspace: string) {}

  watch(change: (event: DataChange) => void, refreshView: () => void) {
    const subscriber = { change, refreshView };
    this.subscribers.add(subscriber);
    if (!this.changes) document.addEventListener("visibilitychange", this.resume);
    this.changes ??= watchChanges(this.pluginId, this.revision, event => {
      this.invalidate();
      for (const sub of this.subscribers) sub.change(event);
    }, () => {
      this.invalidate();
      for (const sub of this.subscribers) sub.refreshView();
    });
    return { ready: this.changes.ready, stop: () => {
      this.subscribers.delete(subscriber);
      if (!this.subscribers.size) {
        document.removeEventListener("visibilitychange", this.resume);
        this.changes?.stop();
        this.changes = undefined;
        this.pending = undefined;
      }
    }};
  }

  private resume = () => {
    if (document.hidden) return;
    // Reconcile once, even if the filesystem watcher was unavailable while suspended.
    this.refresh = true;
    this.invalidate();
    for (const sub of this.subscribers) sub.refreshView();
  };

  read() {
    if (this.pending) return this.pending;
    const request = commands.pluginWorkspace(this.pluginId, this.revision,
      { kind: "search", query: "", refresh: this.refresh });
    this.refresh = false;
    this.pending = request;
    void request.catch(() => { if (this.pending === request) this.pending = undefined; });
    return request;
  }

  invalidate() {
    this.pending = undefined;
  }
}

// Only the launcher and the owning editor participate in a folder change.
type SwitchGuard = { prepare(): Promise<void>; finish?(workspace: string): void };
const guards = new Map<string, Set<SwitchGuard>>();

export function guardWorkspace(plugin: string, guard: SwitchGuard) {
  const group = guards.get(plugin) ?? new Set<SwitchGuard>();
  guards.set(plugin, group);
  group.add(guard);
  return () => {
    group.delete(guard);
    if (!group.size) guards.delete(plugin);
  };
}

export function listenForWorkspaceSwitches() {
  const native = getCurrentWebviewWindow();
  let pending: string | undefined;
  void native.listen<[string, string]>("beam://workspace-prepare", async ({ payload: [plugin, reply] }) => {
    try {
      pending = plugin;
      for (const guard of [...guards.get(plugin) ?? []]) await guard.prepare();
      await emit(reply, "");
    } catch (error) { await emit(reply, errorMessage(error)); }
  });
  void listen<[string, string]>("beam://workspace-finished", ({payload: [plugin, workspace]}) => {
    if (pending !== plugin) return;
    pending = undefined;
    for (const guard of [...guards.get(plugin) ?? []]) guard.finish?.(workspace);
  });
}
