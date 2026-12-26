import { t } from "../i18n.ts";
import { Popover } from "@base-ui/react/popover";
import { ChevronDown, Wrench } from "lucide-react";
import { PluginIcon } from "../PluginIcon";
import { Switch } from "../ui/controls";
import { agentRequest, useAgentStatus } from "./access";

type LocalTools = {
  excluded: ReadonlySet<string>;
  busy: boolean;
  toggle: (id: string, enabled: boolean) => void;
};

export function ChatTools({ local }: { local?: LocalTools }) {
  const { state, busy, error, update } = useAgentStatus();
  if (!state) return null;
  const tools = state.providers.filter(p => p.tools && (!local || p.selected)).sort((a, b) => a.name.localeCompare(b.name));
  const selected = (p: typeof tools[number]) => p.selected && !local?.excluded.has(p.id);
  const count = tools.filter(selected).length;

  return <Popover.Root>
    <Popover.Trigger className="toolbar-button ext-tools-trigger" title={t("AI integrations")}>
      <Wrench size={14} aria-hidden /> {t("Tools")} {state.enabled ? count : "off"} <ChevronDown size={12} aria-hidden />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="ext-chat-position" align="end" side="bottom" sideOffset={5}>
        <Popover.Popup className="ext-chat-popover ext-chat-tools">
          <Popover.Title>{t("AI integrations")}</Popover.Title>
          {!state.enabled ? <p>{t("Turn on “Allow agent tool calls” in Settings → Beam AI → Tools.")}</p>
            : !tools.length ? <p>{t("No enabled plugins offer AI tools.")}</p>
            : <>
              <div className="ext-tool-list">
                {tools.map(p => (
                  <label key={p.id} data-off={!selected(p) || undefined}>
                    <PluginIcon pluginId={p.id} icon={p.icon} />
                    <span title={p.name}>{p.name}</span>
                    <Switch aria-label={p.name} checked={selected(p)} disabled={busy || local?.busy}
                      onCheckedChange={value => local ? local.toggle(p.id, value) : update(agentRequest("integration", value, p))} />
                  </label>
                ))}
              </div>
              <p>{local ? t("Only affects this conversation.") : t("Applies to all chats and profiles.")}</p>
            </>}
          {error && <p role="alert">{error}</p>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
