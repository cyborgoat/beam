import { t } from "../i18n.ts";
import type { WidgetView } from "@beam/plugin-sdk";
import type { WidgetInput_Serialize as Input } from "../bindings";
import { SandboxWorker } from "../plugins/sandbox";
import { pageSize, validCard } from "./contract";

// No RPC dispatcher. Only a user-initiated completion can produce a record.
export function runWidget(input: Input, signal: AbortSignal, offset?: number, month?: string): Promise<WidgetView>;
export function runWidget(input: Input, signal: AbortSignal, rowId: string): Promise<string>;
export function runWidget(input: Input, signal: AbortSignal, request: number | string = 0, month?: string) {
  const rowId = typeof request === "string" ? request : undefined;
  const page = typeof request === "number" ? { offset: request, limit: pageSize } : undefined;
  return new Promise<WidgetView | string>((resolve, reject) => {
    const worker = new SandboxWorker("beam-widget-" + input.plugin, input.code, fail, signal);
    function fail() {
      worker.close();
      reject(Error(t("Widget unavailable")));
    }
    worker.timeout(fail, 3500);
    worker.onmessage = ({ data }) => {
      if (data?.type === "beam.widget.error") return fail();
      if (data?.type !== "beam.widget.result") return;
      worker.close();
      if (page && validCard(data.view)) resolve(data.view);
      else if (rowId !== undefined && typeof data.record === "string") resolve(data.record);
      else fail();
    };
    worker.post({ type: "beam.widget", id: input.spec.id, rowId,
      context: { page, month, rowLeading: true, trailingSection: true, selections: input.selections,
        record: input.record, preferences: input.preferences, size: input.small ? "small" : "medium" } });
  });
}
