import { listen } from "@tauri-apps/api/event";
import type { WorkspaceFolderChange } from "@beam/plugin-sdk";

export type DataChange = {
  pluginId: string;
  revision: number;
  changeId: string;
  documents: Record<string, string | null>;
  folder?: WorkspaceFolderChange;
  affectedIds?: string[];
  changeType?: "create" | "update" | "delete";
};

type Receive = (change: DataChange) => void;
const subscribers = new Set<Receive>();

// A commit result and the native event carry the same opaque change ID.
// Receive whichever arrives first, once per mounted worker. Identical edits
// to an item are independent changes, including rapid updates and undo.
export function publishChange(change: DataChange) {
  for (const receive of subscribers) receive(change);
}

export function watchChanges(pluginId: string, revision: number, receive: Receive, workspaceChanged?: () => void) {
  const seen = new Set<string>();
  const deliver = (change: DataChange) => {
    if (!subscribers.has(deliver) || change.pluginId !== pluginId || change.revision !== revision ||
        seen.has(change.changeId)) return;
    seen.add(change.changeId);
    if (seen.size > 128) seen.delete(seen.values().next().value!);
    receive(change);
  };
  subscribers.add(deliver);
  const subscriptions = [listen<DataChange>("beam://agent-data-change", ({ payload }) => deliver(payload))];
  let timer: ReturnType<typeof setTimeout>;
  if (workspaceChanged) {
    subscriptions.push(listen<string>("beam://workspace-changed", ({ payload }) => {
      if (payload !== pluginId || !subscribers.has(deliver)) return;
      clearTimeout(timer);
      timer = setTimeout(workspaceChanged, 250);
    }));
  }
  return {
    ready: Promise.all(subscriptions),
    stop() {
      subscribers.delete(deliver);
      clearTimeout(timer);
      for (const stop of subscriptions) void stop.then(off => off(), () => {});
    },
  };
}

// Follow A → B → C (or deletion) even if B no longer exists by the time
// the worker reads the first change.
export function mergeDocuments(previous: DataChange["documents"] | undefined, next: DataChange["documents"]) {
  if (!previous) return next;
  const result = { ...previous, ...next };
  for (const [id, moved] of Object.entries(previous)) {
    if (moved !== null && Object.hasOwn(next, moved)) result[id] = next[moved];
  }
  return result;
}
