import type { Catalog, Selection } from "./scope.ts";
export type PageSnapshot = {
  url: string;
  title: string;
  followed?: boolean;
  links?: { label: string; url: string }[];
  timestamp: number;
  text: string;
  truncated?: boolean;
  error?: string;
};

// Only the app's embedded chat worker can attach a broker channel.
// Each turn owns one channel, cancelled even when no HTTP stream is active.
export interface Call {
  id: string;
  name: string;
  args: string;
}
// Conversation-local only. Never serialize arguments or receipts to chat storage.
export class Run {
  settled = new Map<string, "applied" | "declined">();
  uncertain = false;

  key(call: Call) {
    const args = JSON.parse(call.args || "{}");
    // A transfer covers all selected records in one decision. Changing
    // optional arguments cannot reopen a completed or declined review.
    if (call.name === "transfer_records") return JSON.stringify([call.name, args.route]);
    return JSON.stringify([call.name, Object.keys(args).sort().map(k => [k, args[k]])]);
  }

  async execute(agent: Agent, calls: Call[]) {
    const keys = calls.map(c => this.key(c));
    const fresh = calls.filter((_, i) => !this.settled.has(keys[i]));
    this.uncertain = true;
    const results = fresh.length ? await agent.execute(fresh) : [];
    if (results.length !== fresh.length) throw Error("Incomplete tool receipts");
    let index = 0;
    const merged: Result[] = keys.map(key => {
      const state = this.settled.get(key);
      if (state) return { error: "Already " + state + ". Do not repeat.", summary: "Already " + state };
      return results[index++];
    });
    merged.forEach((r, i) => {
      if (r.changedData === true) this.settled.set(keys[i], "applied");
      if (r.error?.startsWith("Declined")) this.settled.set(keys[i], "declined");
    });
    this.uncertain = false;
    return merged;
  }
}

export interface Result {
  changedData?: boolean;
  error?: string;
  summary: string;
  value?: unknown;
  sources?: { label: string; url: string }[];
  open?: {
    id: string;
    command: string;
    argument?: string;
    title: string;
    revision: number;
    plugin?: string;
    icon?: string;
  };
}
export type Agent = {
  approveSummary(): Promise<boolean>;
  pages(urls: string[], scope: string, follow?: boolean): Promise<PageSnapshot[]>;
  list(reconcile: boolean, mentions: string[]): Promise<Catalog | unknown[]>;
  select(selection: Selection): Promise<Catalog>;
  execute(calls: Call[]): Promise<Result[]>;
  close(): void;
};

export function connect(chatId: string, signal?: AbortSignal): Agent {
  const { port1, port2 } = new MessageChannel();
  globalThis.postMessage({ type: "agent", chatId }, { transfer: [port2] });
  let rejectPending: ((reason: Error) => void) | undefined;
  function close() {
    signal?.removeEventListener("abort", close);
    port1.postMessage({ type: "stop" });
    port1.close();
    rejectPending?.(new Error("Stopped"));
  }
  signal?.addEventListener("abort", close, { once: true });
  function request<T>(payload: object) {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(new Error("Stopped"));
      rejectPending = reject;
      port1.onmessage = ({ data }) => {
        rejectPending = undefined;
        if (data.error) reject(new Error(data.error));
        else resolve(data.value);
      };
      port1.postMessage(payload);
    });
  }
  return {
    approveSummary: () => request({ type: "summary-approval" }),
    pages: (urls, scope, follow) => request({ type: "pages", urls, scope, follow }),
    list: (reconcile, mentions) => request({ type: "list", reconcile, mentions }),
    select: selection => request({ type: "select", selection }),
    execute: (calls) => request({ type: "execute", calls }),
    close,
  };
}
