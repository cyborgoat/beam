import { useEffect, useState } from "react";
import { PluginIcon } from "../PluginIcon";
import { Alert, Button, ConfirmDialog, Select, Switch } from "../ui/controls";
import { agentRequest, useAgentStatus } from "./access";
import "./tools.css";

export function AgentTools({ enabled }: { enabled: boolean }) {
  const { state, busy, error, update } = useAgentStatus();
  const active = enabled && state?.enabled;
  return (
    <>
      <section className="plugin-section">
        {error && <Alert>{error}</Alert>}
        <div className="preference-card">
          <div className="plugin-row">
            <span>Allow agent tool calls</span>
            <Switch
              aria-label="Allow agent tool calls"
              checked={!!active}
              disabled={!enabled || !state || busy}
              onCheckedChange={(v) => update(agentRequest("enable", v))}
            />
          </div>
        </div>
        {active && (
          <p className="ai-hint">
            Enabled integrations can share private text with the active model across all chats and profiles.
            New plugins start selected. You still review changes.
          </p>
        )}
      </section>
      {active && !state.providers.length && (
        <p className="ai-hint">Enable a plugin in Beam to use it here.</p>
      )}
      {active &&
        [true, false].map((tools) => {
          const providers = state.providers
            .filter((p) => Boolean(p.tools) === tools)
            .sort((a, b) => a.name.localeCompare(b.name));
          if (!providers.length) return null;
          return (
            <section className="plugin-section" key={String(tools)}>
              <h2 className="preferences-section-label">{tools ? "Integrations" : "Open in Beam"}</h2>
              <div className="preference-card ai-integrations">
                {providers.map((p) => (
                  <div className="plugin-row" data-off={!p.selected || undefined} key={p.id}>
                    <PluginIcon pluginId={p.id} icon={p.icon} />
                    <div className="ai-integration-info">
                      {p.name}
                      <small>{p.description}</small>
                    </div>
                    <Switch
                      aria-label={p.name}
                      checked={p.selected}
                      disabled={busy}
                      onCheckedChange={(v) => update(agentRequest("integration", v, p))}
                    />
                  </div>
                ))}
              </div>
              <p className="ai-hint">
                {tools
                  ? "Turn off a plugin to stop sharing its data. Model providers may retain previous results."
                  : "Beam AI can suggest opening these plugins. You complete the action yourself."}
              </p>
            </section>
          );
        })}
    </>
  );
}

const periods = ["Never", "3 days", "7 days", "14 days", "30 days"];
export function AgentSettings({ enabled }: { enabled: boolean }) {
  const [error, problem] = useState("");
  const [clear, confirm] = useState(false);
  const [notice, notify] = useState("");
  const [days, setDays] = useState<number>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void agentRequest<number>("history.policy").then(setDays).catch(reason => problem(String(reason)));
  }, []);
  async function changePeriod(period: string) {
    setSaving(true);
    problem("");
    try {
      setDays(await agentRequest<number>("history.setPolicy", parseInt(period, 10) || 0));
    } catch (reason) {
      problem(String(reason));
    } finally {
      setSaving(false);
    }
  }
  async function clearHistory() {
    notify("");
    problem("");
    try {
      await agentRequest("clear");
      notify("History cleared.");
    } catch (reason) {
      problem(String(reason));
    }
  }

  return (
    <>
      <section className="plugin-section">
        <h2 className="preferences-section-label">History & privacy</h2>
        <div className="preference-card">
          <div className="plugin-row">
            <span>Auto-archive inactive chats</span>
            <Select label="Auto-archive inactive chats" options={periods} disabled={days === undefined || saving}
              value={days ? days + " days" : "Never"} onChange={changePeriod} />
          </div>
        </div>
        <p className="ai-hint">Applies to all profiles. Pinned chats, active conversations, drafts and running replies stay in Recent. Archiving never deletes a chat.</p>
        <Button disabled={enabled} onClick={() => confirm(true)}>
          Clear chat history…
        </Button>
        <p className="ai-hint">
          {notice ||
            "Disable Beam AI to clear local history across profiles. Connections and keys are preserved."}
        </p>
        <p className="ai-hint">
          Upgrading from the downloadable version? Re-enter your API key once in the selected profile. Keyless
          models need no changes.
        </p>
        {error && <Alert>{error}</Alert>}
      </section>
      {clear && (
        <ConfirmDialog
          title="Clear all chat history?"
          description="This permanently deletes every local chat, including archived conversations."
          confirmLabel="Clear history"
          onCancel={() => confirm(false)}
          onConfirm={() => {
            confirm(false);
            void clearHistory();
          }}
        />
      )}
    </>
  );
}
