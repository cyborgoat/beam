import { Popover } from "@base-ui/react/popover";
import { ChevronDown, Wrench } from "lucide-react";
import { PluginIcon } from "../PluginIcon";
import { Switch } from "../ui/controls";
import { agentRequest, useAgentStatus } from "./access";

export function ChatTools() {
  const { state, busy, error, update } = useAgentStatus();
  if (!state) return null;
  const tools = state.providers.filter(p => p.tools).sort((a, b) => a.name.localeCompare(b.name));
  const count = tools.filter(p => p.selected).length;

  return <Popover.Root>
    <Popover.Trigger className="toolbar-button ext-tools-trigger" title="AI integrations">
      <Wrench size={14} aria-hidden /> Tools {state.enabled ? count : "off"} <ChevronDown size={12} aria-hidden />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="ext-chat-position" align="end" side="bottom" sideOffset={5}>
        <Popover.Popup className="ext-chat-popover ext-chat-tools">
          <Popover.Title>AI integrations</Popover.Title>
          {!state.enabled ? <p>Turn on “Allow agent tool calls” in Settings → AI → Tools.</p>
            : !tools.length ? <p>No enabled plugins offer AI tools.</p>
            : <>
              <div className="ext-tool-list">
                {tools.map(p => (
                  <label key={p.id} data-off={!p.selected || undefined}>
                    <PluginIcon pluginId={p.id} icon={p.icon} />
                    <span title={p.name}>{p.name}</span>
                    <Switch aria-label={p.name} checked={p.selected} disabled={busy}
                      onCheckedChange={value => update(agentRequest("integration", value, p))} />
                  </label>
                ))}
              </div>
              <p>Applies to all chats and profiles.</p>
            </>}
          {error && <p role="alert">{error}</p>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
