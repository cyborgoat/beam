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
export interface Result {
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
  list(): Promise<unknown[] | {
    definitions: unknown[];
    activePlugin: { id: string; name: string; view: string };
  }>;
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
    list: () => request({ type: "list" }),
    execute: (calls) => request({ type: "execute", calls }),
    close,
  };
}
