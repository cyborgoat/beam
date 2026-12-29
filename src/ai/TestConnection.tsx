import { CircleAlert, CircleCheck, CircleDashed, CircleSlash, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { connectionMessage, statusMessage } from "../../packages/ai-chat/src/diagnostics";
import { commands, type ModuleInfo } from "../bindings";
import { label, t } from "../i18n.ts";
import { Button } from "../ui/controls";
import { AI_CHAT_ID } from "./access";

const icons = { running: CircleDashed, success: CircleCheck, error: CircleAlert, cancelled: CircleSlash };
type Status = { kind: keyof typeof icons; message: string };
type Probe = {
  waiting: string;
  check: (id: string) => Promise<{ ok: boolean; message: string }>;
  cancel: (id: string) => Promise<void>;
  describeError: (reason: unknown) => string;
};

export function useConnectionTest() {
  const request = useRef<() => void>(undefined);
  const [status, setStatus] = useState<Status>();
  // Keep the cancellation target from when the request began, even if the
  // selected profile changes. Late responses must not replace a newer test.
  const stop = useCallback(() => {
    request.current?.();
    request.current = undefined;
  }, []);
  useEffect(() => stop, [stop]);
  const reset = useCallback(() => { stop(); setStatus(undefined); }, [stop]);

  async function start(probe: Probe) {
    if (request.current) return;
    const id = crypto.randomUUID();
    const cancel = () => void probe.cancel(id).catch(() => {});
    request.current = cancel;
    setStatus({ kind: "running", message: probe.waiting });
    try {
      const { ok, message } = await probe.check(id);
      if (request.current === cancel) setStatus({ kind: ok ? "success" : "error", message });
    } catch (reason) {
      if (request.current === cancel) setStatus({ kind: "error", message: probe.describeError(reason) });
    } finally {
      if (request.current === cancel) request.current = undefined;
    }
  }

  function cancel() {
    stop();
    setStatus({ kind: "cancelled", message: t("Test cancelled") });
  }
  return { status, running: status?.kind === "running", start, cancel, reset };
}

export function ConnectionControls({ test, onTest, disabled, idle }: {
  test: ReturnType<typeof useConnectionTest>;
  onTest: () => void;
  disabled: boolean;
  idle?: string;
}) {
  const { status, running } = test;
  const Icon = status && icons[status.kind];
  return <>
    <Button type="button" className="connection-test" data-running={running || undefined}
      disabled={!running && disabled} onClick={running ? test.cancel : onTest}>
      {running && <X size={13} aria-hidden/>}
      {running ? t("Cancel test") : t("Test Connection")}
    </Button>
    <span className="connection-status" role="status" aria-atomic="true" data-state={status?.kind}>
      {Icon && <Icon size={14} aria-hidden/>}
      {status ? <span>{status.message}</span> : idle}
    </span>
  </>;
}

export function TestConnection({ module, profileId, disabled }: {
  module: ModuleInfo;
  profileId: string;
  disabled: boolean;
}) {
  const { fields, plugin_revision: revision } = module;
  const setting = (key: string) => fields.find(field => field.key === key)?.value;
  const endpoint = fields.find(field => field.control.kind === "endpoint")?.value;
  const modelName = setting("model")?.trim();
  const mode = setting("network.proxy") || "Automatic";
  const address = mode === "Custom" ? setting("network.proxyUrl")?.trim() ?? "" : "";
  const seconds = setting("network.timeout") || "90";
  const test = useConnectionTest();
  const valid = !!endpoint && !!modelName && /^\d+$/.test(seconds) && Number(seconds) >= 1 && Number(seconds) <= 90 &&
    (mode !== "Custom" || !!address);

  useEffect(test.reset, [test.reset, revision, endpoint, modelName, seconds, mode, address, profileId]);

  function start(tools = false) {
    if (!valid) return;
    void test.start({
      waiting: t("Waiting for a model reply…"),
      cancel: id => commands.pluginCancelHttp(AI_CHAT_ID, revision, id),
      describeError: reason => label(connectionMessage(reason)),
      async check(id) {
        const { status, elapsed_ms, replied } = await commands.testAiConnection(id, revision, endpoint, modelName, profileId, tools);
        const message = tools && status >= 200 && status < 300
          ? replied ? t("Model returned a valid tool call.") : t("The model did not return a valid tool call.")
          : replied ? t("Model replied successfully.") : label(statusMessage(status));
        return { ok: replied, message: "HTTP " + status + " · " + elapsed_ms + " ms — " + message };
      },
    });
  }

  return <>
    {!test.running && <Button type="button" className="connection-test" disabled={!valid || disabled}
      onClick={() => start(true)}>{t("Test Tools")}</Button>}
    <ConnectionControls test={test} onTest={() => start()} disabled={!valid || disabled}/>
  </>;
}
