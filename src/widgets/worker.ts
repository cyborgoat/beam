import type { WidgetView } from "@beam/plugin-sdk";
import type { WidgetInput_Serialize as Input } from "../bindings";
import { SANDBOX_BOOTSTRAP } from "../plugins/sandbox";
import { validCard } from "./contract";

// No RPC dispatcher. Only a user-initiated completion can produce a record.
export function runWidget(input: Input): Promise<WidgetView>;
export function runWidget(input: Input, rowId: string): Promise<string>;
export function runWidget(input: Input, rowId?: string) {
  return new Promise<WidgetView | string>((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([SANDBOX_BOOTSTRAP, "\n", input.code], { type: "text/javascript" }));
    let worker: Worker;
    try {
      worker = new Worker(url, { name: "beam-widget-" + input.plugin });
    } finally {
      URL.revokeObjectURL(url);
    }
    const stop = () => { clearTimeout(timeout); worker.terminate(); };
    const fail = () => { stop(); reject(Error("Widget unavailable")); };
    const timeout = setTimeout(fail, 3500);
    worker.onerror = worker.onmessageerror = fail;
    worker.onmessage = ({ data }) => {
      if (data?.type === "beam.widget.error") return fail();
      if (data?.type !== "beam.widget.result") return;
      stop();
      if (rowId === undefined && validCard(data.view)) resolve(data.view);
      else if (rowId !== undefined && typeof data.record === "string") resolve(data.record);
      else fail();
    };
    worker.postMessage({ type: "beam.widget", id: input.spec.id, rowId,
      context: { record: input.record, preferences: input.preferences, size: input.small ? "small" : "medium" } });
  });
}
