import { watchChanges, type DataChange } from "../ai/dataChanges";
import { commands } from "../bindings";

// One native subscription and one unfiltered metadata read per editor window.
// Bodies and recovery records stay in the worker that owns the document.
export class NotebookIndex {
  private pending?: Promise<string>;
  private refresh = false;
  private changes?: ReturnType<typeof watchChanges>;
  private subscribers = new Set<{ change: (event: DataChange) => void; notes: () => void }>();
  private listeners = new Set<() => void>();
  readonly key: string;
  collapsed: boolean;
  constructor(readonly pluginId: string, readonly revision: number, readonly notebook: string) {
    this.key = "editor:files:" + pluginId + ":" + notebook;
    this.collapsed = localStorage.getItem(this.key + ":collapsed") === "true";
  }

  watch(change: (event: DataChange) => void, notes: () => void) {
    const subscriber = { change, notes };
    this.subscribers.add(subscriber);
    if (!this.changes) document.addEventListener("visibilitychange", this.resume);
    this.changes ??= watchChanges(this.pluginId, this.revision, event => {
      this.invalidate();
      for (const sub of this.subscribers) sub.change(event);
    }, () => {
      this.invalidate();
      for (const sub of this.subscribers) sub.notes();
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
    for (const sub of this.subscribers) sub.notes();
  };

  read() {
    if (this.pending) return this.pending;
    const request = commands.pluginNotes(this.pluginId, this.revision,
      { kind: "search", query: "", refresh: this.refresh });
    this.refresh = false;
    this.pending = request;
    void request.catch(() => { if (this.pending === request) this.pending = undefined; });
    return request;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  invalidate() {
    this.pending = undefined;
    for (const listener of this.listeners) listener();
  }
}
