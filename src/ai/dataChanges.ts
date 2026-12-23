import { listen } from "@tauri-apps/api/event";

export type DataChange = {
  pluginId: string;
  documents: Record<string, string | null>;
  affectedIds?: string[];
  changeType?: "create" | "update" | "delete";
};

type Subscriber = { pluginId: string; receive: (change: DataChange) => void; last?: DataChange };
const subscribers = new Set<Subscriber>();

export function watchChanges(pluginId: string, receive: Subscriber["receive"]) {
  const subscriber: Subscriber = { pluginId, receive };
  subscribers.add(subscriber);
  const stop = listen<DataChange>("beam://agent-data-change", ({ payload }) => {
    if (payload.pluginId !== pluginId || !subscribers.has(subscriber)) return;
    subscriber.last = payload;
    receive(payload);
  });
  return () => {
    subscribers.delete(subscriber);
    void stop.then(off => off(), () => {});
  };
}

// Native events also reach other windows. If the initiating window hasn't
// received one at commit time, refresh its mounted views directly.
export function storageCommit(pluginId: string, effect: Record<string, unknown>) {
  const waiting = [...subscribers].filter(s => s.pluginId === pluginId).map(s => [s, s.last] as const);
  return () => {
    const type = effect.changeType;
    const change: DataChange = {
      pluginId, documents: {},
      changeType: type === "create" || type === "update" || type === "delete" ? type : undefined,
      affectedIds: Array.isArray(effect.affectedIds)
        ? effect.affectedIds.filter(id => typeof id === "string" && id.length <= 256).slice(0, 100) : [],
    };
    for (const [subscriber, previous] of waiting) {
      if (!subscribers.has(subscriber)) continue;
      const last = subscriber.last;
      if (last && last !== previous && last.changeType === change.changeType &&
        JSON.stringify(last.affectedIds) === JSON.stringify(change.affectedIds)) continue;
      subscriber.receive(change);
    }
  };
}
