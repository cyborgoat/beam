export const SANDBOX_BOOTSTRAP = `"use strict";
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
