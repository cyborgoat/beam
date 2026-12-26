import { t } from "../i18n.ts";
import { useEffect, useRef, useState } from "react";
import { connectionMessage, statusMessage } from "../../packages/ai-chat/src/diagnostics";
import { commands } from "../bindings";
import { Button } from "../ui/controls";

type Props = { endpoint?: string; timeout?: string; proxy?: string; proxyUrl?: string; disabled: boolean };

export function TestConnection({ endpoint, timeout, proxy, proxyUrl, disabled }: Props) {
  const mode = proxy || "Automatic";
  const address = mode === "Custom" ? proxyUrl?.trim() ?? "" : "";
  const seconds = timeout || "90";
  return <Probe key={JSON.stringify([endpoint, seconds, mode, address])}
    endpoint={endpoint ?? ""} timeout={seconds} proxy={mode} proxyUrl={address} disabled={disabled}/>;
}

function Probe({ endpoint, timeout, proxy, proxyUrl, disabled }: Required<Props>) {
  const current = useRef<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState("");
  const valid = !!endpoint && /^\d+$/.test(timeout) && Number(timeout) >= 1 && Number(timeout) <= 90 &&
    (proxy !== "Custom" || !!proxyUrl);

  function cancel() {
    const id = current.current;
    current.current = null;
    if (id) void commands.pluginCancelHttp("", 0, id).catch(() => {});
  }
  useEffect(() => cancel, []);

  async function test() {
    if (current.current) return;
    const id = crypto.randomUUID();
    current.current = id;
    setRunning(true);
    setResult("");
    try {
      const { status, elapsed_ms } = await commands.testAiConnection(id, endpoint, timeout, proxy, proxyUrl);
      if (current.current === id) setResult(`HTTP ${status} · ${elapsed_ms} ms — ${statusMessage(status, true)}`);
    } catch (error) {
      if (current.current === id) setResult(connectionMessage(error));
    } finally {
      if (current.current === id) {
        current.current = null;
        setRunning(false);
      }
    }
  }

  return <section className="plugin-section">
    <div className="scope-section-header">
      <h2 className="preferences-section-label">{t("Connection check")}</h2>
      {running ? <Button variant="ghost" type="button" onClick={() => { cancel(); setRunning(false); }}>{t("Cancel test")}</Button>
        : <Button type="button" disabled={!valid || disabled} onClick={() => void test()}>{t("Test Connection")}</Button>}
    </div>
    {endpoint && <p className="plugin-section-hint connection-target">{endpoint}</p>}
    <p className="plugin-section-hint">{t("Checks reachability only. No API key, prompt or model is sent.")}</p>
    <div role="status">{running ? t("Connecting…") : result}</div>
  </section>;
}
