import type { WidgetView } from "@beam/plugin-sdk";
import type { WidgetInput_Serialize as Input } from "../bindings";
import { SandboxWorker } from "../plugins/sandbox";
import { validCard } from "./contract";

// No RPC dispatcher. Only a user-initiated completion can produce a record.
export function runWidget(input: Input, signal: AbortSignal): Promise<WidgetView>;
export function runWidget(input: Input, signal: AbortSignal, rowId: string): Promise<string>;
export function runWidget(input: Input, signal: AbortSignal, rowId?: string) {
  return new Promise<WidgetView | string>((resolve, reject) => {
    const worker = new SandboxWorker("beam-widget-" + input.plugin, input.code, fail, signal);
    function fail() {
      worker.close();
      reject(Error("Widget unavailable"));
    }
    worker.timeout(fail, 3500);
    worker.onmessage = ({ data }) => {
      if (data?.type === "beam.widget.error") return fail();
      if (data?.type !== "beam.widget.result") return;
      worker.close();
      if (rowId === undefined && validCard(data.view)) resolve(data.view);
      else if (rowId !== undefined && typeof data.record === "string") resolve(data.record);
      else fail();
    };
    worker.post({ type: "beam.widget", id: input.spec.id, rowId,
      context: { record: input.record, preferences: input.preferences, size: input.small ? "small" : "medium" } });
  });
}
