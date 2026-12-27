export type Diagram = { url: string; width: number; height: number };

// Serialize work across a long transcript, reusing the parser until idle.
// Termination also stops a synchronous layout that has become unresponsive.
let worker: Worker | undefined;
let idle: number | undefined;
let queue = Promise.resolve();
function stop() {
  worker?.terminate();
  worker = undefined;
}

export function renderDiagram(source: string, dark: boolean, signal: AbortSignal) {
  const result = queue.then(() => new Promise<Diagram | null>(resolve => {
    if (signal.aborted) return resolve(null);
    window.clearTimeout(idle);
    const active = worker ??= new Worker(new URL("./mermaid.worker.ts", import.meta.url), { type: "module" });
    function finish(image: Diagram | null) {
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      active.onmessage = active.onerror = null;
      if (!image) stop();
      else idle = window.setTimeout(stop, 30000);
      resolve(image);
    }
    const cancel = () => finish(null);
    const timeout = window.setTimeout(cancel, 5000);
    signal.addEventListener("abort", cancel, { once: true });
    active.onerror = cancel;
    active.onmessage = event => finish(event.data);
    active.postMessage({ source, dark });
  })).catch(() => null);
  queue = result.then(() => {});
  return result;
}
