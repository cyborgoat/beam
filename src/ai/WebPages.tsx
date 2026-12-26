import { t } from "../i18n.ts";
import { useEffect, useState } from "react";
import { commands, type Status } from "../bindings";
import { Button, Alert } from "../ui/controls";

export function WebPages() {
  const [state, setState] = useState<Status>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function update(remove: string | null = null) {
    setBusy(true);
    try {
      setState(await commands.readerSettings(remove));
      setError("");
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void update(); }, []);
  const status = state?.connected ? t("Connected") : state?.installed ? t("Waiting for browser") : t("Not installed");
  return <>
    <section className="plugin-section">
      <h2 className="preferences-section-label">{t("Reading links")}</h2>
      <p className="ai-hint">{t("When you send a message, Beam reads up to five public HTTPS links. The extracted text goes to your model and is saved with the chat.")}</p>
    </section>
    <section className="plugin-section">
      <h2 className="preferences-section-label">{t("Chrome and Edge")}</h2>
      {error && <Alert>{error}</Alert>}
      <div className="preference-card">
        <div className="plugin-row">
          <span className="ai-integration-info">{t("Browser extension")}<small>{state ? status : t("Checking…")}</small></span>
          <Button variant="ghost" disabled={busy} onClick={() => void update()}>{t("Refresh")}</Button>
        </div>
        {state?.sites.map(site => <div className="plugin-row" key={site}>
          <span className="ai-integration-info">{new URL(site).hostname}<small>{state.online.includes(site) ? t("Ask before sharing") : t("Browser offline")}</small></span>
          <Button variant="ghost" disabled={busy} onClick={() => void update(site)}>{t("Remove")}</Button>
        </div>)}
      </div>
      <p className="ai-hint">{t("For approved sites, leave the exact page open. Beam asks before sharing each page. Removing a site restores public reading. To revoke browser permissions while offline, use the browser’s extension settings.")}</p>
    </section>
    <section className="plugin-section">
      <h2 className="preferences-section-label">{t("Local setup")}</h2>
      <ol className="ai-hint">
        <li>{t("From the Beam repository run")} <code>node apps/browser-extension/install.mjs</code>{t(", then refresh here.")}</li>
        <li>{t("In Chrome or Edge, enable Developer mode in Extensions and choose Load unpacked. Select")} <code>apps/browser-extension</code>.</li>
        <li>{t("Open a signed-in page, select Beam Reader in the browser toolbar and allow the site. Refresh here to check access.")}</li>
      </ol>
    </section>
  </>;
}
