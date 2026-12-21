import { Menu } from "@base-ui/react/menu";
import { Ellipsis, Unplug } from "lucide-react";
import { useState } from "react";
import { PluginIcon } from "../PluginIcon";
import { Alert, Button, ConfirmDialog, Switch } from "../ui/controls";
import { agentRequest, type Status, useAgentStatus } from "./access";
import "./tools.css";

export function AgentTools({ enabled }: { enabled: boolean }) {
  const [state, set] = useAgentStatus(true);
  const [error, problem] = useState("");
  const [busy, setBusy] = useState(false);
  const active = enabled && state?.enabled;
  function update(change: Promise<Status>) {
    setBusy(true);
    problem("");
    void change
      .then(set)
      .catch((reason) => problem(String(reason)))
      .finally(() => setBusy(false));
  }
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
            Your selections apply to every model profile. Beam asks before sharing private text or making
            changes.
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
                    {p.allowed && (
                      <Menu.Root>
                        <Menu.Trigger className="icon-button" disabled={busy} aria-label={"Manage " + p.name}>
                          <Ellipsis size={16} />
                        </Menu.Trigger>
                        <Menu.Portal>
                          <Menu.Positioner align="end" sideOffset={4} className="manager-positioner">
                            <Menu.Popup className="manager-menu">
                              <Menu.Item
                                onClick={() => update(agentRequest("grant", false, p, state.profile))}
                              >
                                <Unplug size={14} /> Revoke access
                              </Menu.Item>
                            </Menu.Popup>
                          </Menu.Positioner>
                        </Menu.Portal>
                      </Menu.Root>
                    )}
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
                  ? "Approve access on first use. Use the plugin menu to revoke it. Model providers may retain shared content."
                  : "AI can suggest opening these plugins. You complete the action yourself."}
              </p>
            </section>
          );
        })}
    </>
  );
}

export function AgentSettings({ enabled }: { enabled: boolean }) {
  const [error, problem] = useState("");
  const [clear, confirm] = useState(false);
  const [notice, notify] = useState("");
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
        <Button disabled={enabled} onClick={() => confirm(true)}>
          Clear chat history…
        </Button>
        <p className="ai-hint">
          {notice ||
            "Disable AI Chat to clear local history across profiles. Connections and keys are preserved."}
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
