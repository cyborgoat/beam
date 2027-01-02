import { t } from "../i18n.ts";
const SANDBOX_BOOTSTRAP = `"use strict";
(() => {
  const blocked = [
    "Worker", "SharedWorker", "BroadcastChannel", "WebTransport",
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
    // Some browsers expose these on WorkerGlobalScope's prototype too.
    for (let proto = Object.getPrototypeOf(globalThis); proto; proto = Object.getPrototypeOf(proto)) {
      if (Object.hasOwn(proto, key)) Reflect.deleteProperty(proto, key);
    }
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

// Own resources here, never a protocol dispatcher. Each caller decides which
// messages its worker can send. Search and widgets have no command RPC access.
export class SandboxWorker<Message = unknown> {
  private readonly worker: Worker;
  private readonly timers = new Set<number>();
  private closed = false;

  constructor(name: string, code: string, private readonly onFailure: (message: string) => void,
    private readonly signal?: AbortSignal) {
    signal?.throwIfAborted();
    const url = URL.createObjectURL(new Blob([SANDBOX_BOOTSTRAP, "\n", code], { type: "text/javascript" }));
    try {
      this.worker = new Worker(url, { name });
    } finally {
      URL.revokeObjectURL(url);
    }
    this.worker.onerror = event => this.fail(event.message || t("Plugin crashed unexpectedly."));
    this.worker.onmessageerror = () => this.fail(t("Plugin sent an unreadable message."));
    signal?.addEventListener("abort", this.abort, { once: true });
  }

  private readonly abort = () => this.fail(t("Plugin interrupted."));

  protected fail(message: string) {
    if (this.closed) return;
    this.close();
    this.onFailure(message);
  }

  set onmessage(handler: Worker["onmessage"]) {
    this.worker.onmessage = handler;
  }

  post(message: Message, transfer: Transferable[] = []) {
    if (this.closed) return;
    try {
      this.worker.postMessage(message, transfer);
    } catch {
      this.fail(t("Could not send a message to the plugin."));
    }
  }

  timeout(callback: () => void, delay: number) {
    if (this.closed) return () => {};
    const id = window.setTimeout(() => {
      if (this.timers.delete(id)) callback();
    }, delay);
    this.timers.add(id);
    return () => {
      if (this.timers.delete(id)) window.clearTimeout(id);
    };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.signal?.removeEventListener("abort", this.abort);
    for (const id of this.timers) window.clearTimeout(id);
    this.timers.clear();
    this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
    this.worker.terminate();
  }
}
