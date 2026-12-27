import { useEffect, useState } from "react";
import { commands } from "../bindings";
import { t, label } from "../i18n.ts";
import { ApiKeyInput } from "../plugins/PluginAccess";
import { Alert, Button, Input, Select, Switch } from "../ui/controls";
import { agentRequest, type SearchProvider } from "./access";
import { ConnectionControls, useConnectionTest } from "./TestConnection";

type Format = Exclude<SearchProvider, "custom"> | "searxng";
type Config = {
  enabled: boolean;
  active: SearchProvider | null;
  keys: SearchProvider[];
  custom: { url: string; format: Format } | null;
  revision: number;
};
const names = { brave: "Brave Search", tavily: "Tavily", exa: "Exa", searxng: "SearXNG JSON" };
function display(value: string) {
  return value === "custom" ? t("Custom") : names[value as Format];
}

export function WebSearchSettings({ enabled }: { enabled: boolean }) {
  const [config, setConfig] = useState<Config>();
  const [provider, setProvider] = useState<SearchProvider>("brave");
  const [format, setFormat] = useState<Format>("tavily");
  const [endpoint, setEndpoint] = useState("");
  const [secret, setSecret] = useState<string>();
  const [saving, setSaving] = useState(false);
  const test = useConnectionTest();
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");

  function clear() { test.reset(); setFeedback(""); setError(""); }
  useEffect(() => {
    let live = true;
    void agentRequest<Config>("search.settings").then(saved => {
      if (!live) return;
      setConfig(saved);
      setProvider(saved.active ?? "brave");
      setFormat(saved.custom?.format ?? "tavily");
      setEndpoint(saved.custom?.url ?? "");
    }).catch(reason => { if (live) setError(label(String(reason))); });
    return () => { live = false; };
  }, []);

  const custom = provider === "custom";
  const changed = custom && (format !== config?.custom?.format || endpoint.trim() !== config?.custom?.url);
  const connected = !!config?.keys.includes(provider) && !changed;
  const forget = connected && secret === "";
  const active = provider === config?.active && !changed && secret === undefined;
  const locked = !config || !enabled || saving;
  const disabled = locked || !config?.enabled || test.running;
  const canSave = !disabled && !active && (!secret || !!secret.trim()) &&
    (custom ? !!endpoint.trim() : connected || !!secret?.trim());
  async function save(nextEnabled?: boolean) {
    if (!config || locked || (nextEnabled === undefined && !canSave)) return;
    clear();
    setSaving(true);
    try {
      // Toggling access never submits unsaved credentials or provider edits.
      const change = nextEnabled === undefined ? {
        provider, key: secret ?? (changed ? "" : undefined),
        custom: custom ? { format, url: endpoint.trim() } : undefined,
      } : { enabled: nextEnabled };
      setConfig(await agentRequest<Config>("search.save", { revision: config.revision, ...change }));
      if (nextEnabled === undefined) {
        setSecret(undefined);
        setFeedback(forget ? t("API key cleared") : t("Search settings saved"));
      }
    } catch (reason) { setError(label(String(reason))); }
    finally { setSaving(false); }
  }
  function start() {
    if (!config || !active || disabled) return;
    setFeedback("");
    setError("");
    void test.start({
      waiting: t("Testing search…"),
      cancel: id => commands.cancelPage(id),
      describeError: reason => label(String(reason)),
      async check(requestId) {
        await agentRequest("search.test", { requestId, revision: config.revision });
        return { ok: true, message: t("Connected") };
      },
    });
  }

  return <section className="plugin-section">
    <form className="preference-card ai-search-settings" onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="plugin-row">
        <span>{t("Web Search")}</span>
        <Switch aria-label={t("Web Search")} checked={!!config?.enabled} disabled={locked}
          onCheckedChange={next => void save(next)}/>
      </div>
      {config?.enabled && <>
        <div className="plugin-row">
          <span>{t("Search provider")}</span>
          <Select label={t("Search provider")} options={["brave", "tavily", "exa", "custom"]} value={provider}
            renderOption={display} disabled={disabled}
            onChange={next => { setProvider(next as SearchProvider); setSecret(undefined); clear(); }}/>
        </div>
        {custom && <>
          <div className="plugin-row">
            <span>{t("API format")}</span>
            <Select label={t("API format")} options={["brave", "tavily", "exa", "searxng"]} value={format}
              renderOption={display} disabled={disabled} onChange={next => { setFormat(next as Format); setSecret(undefined); clear(); }}/>
          </div>
          <label className="plugin-row" data-base-url>
            <span>{t("Endpoint URL")}</span>
            <Input required type="url" value={endpoint} placeholder="https://example.org/search" disabled={disabled}
              maxLength={1024} spellCheck={false} onChange={e => { setEndpoint(e.target.value); setSecret(undefined); clear(); }}/>
          </label>
        </>}
        <div className="plugin-row">
          <span>{custom ? t("API key (optional)") : t("API key")}</span>
          <ApiKeyInput key={provider + config?.revision} label={t("Search API key")} value={secret ?? ""}
            connected={connected && secret === undefined} disabled={disabled}
            onChange={key => { clear(); setSecret(key); }}/>
        </div>
        <div className="plugin-row ai-search-actions">
          {active ? <ConnectionControls test={test} onTest={start} disabled={disabled} idle={feedback || t("Active")}/>
            : <span role="status">{feedback || (forget ? t("Save to clear this key") : "")}</span>}
          <Button type="submit" disabled={!canSave}>
            {t("Save")}
          </Button>
        </div>
      </>}
    </form>
    {error && <Alert>{error}</Alert>}
    {config?.enabled && changed && config.keys.includes("custom") && !secret &&
      <p className="ai-hint">{t("Saving this endpoint without a key clears the previous custom key.")}</p>}
    {config?.enabled && <p className="ai-hint">{t("One provider for all profiles. Turn on Web Search in each chat to share search queries and read top results.")}</p>}
  </section>;
}
