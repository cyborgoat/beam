import { t } from "../i18n.ts";
import { Popover } from "@base-ui/react/popover";
import { ChevronDown, Globe, Wrench } from "lucide-react";
import { useId, useState } from "react";
import { commands } from "../bindings";
import type { ChatSessions } from "@beam/plugin-sdk";
import type { Dispatch } from "../plugins/components/ViewTools";
import { PluginIcon } from "../PluginIcon";
import { Switch } from "../ui/controls";
import { agentRequest, useAgentStatus } from "./access";

type LocalTools = {
  excluded: ReadonlySet<string>;
  busy: boolean;
  toggle: (id: string, enabled: boolean) => void;
};

export function ChatTools({ local, sessions, dispatch }: { local?: LocalTools; sessions?: ChatSessions; dispatch: Dispatch }) {
  const current = sessions?.items.find(item => item.id === sessions.activeId);
  const [settingsError, setSettingsError] = useState("");
  const { state, busy, error, update } = useAgentStatus();
  const scopeId = useId();
  if (!state) return null;
  const tools = state.providers.filter(p => p.tools && (!local || p.selected)).sort((a, b) => a.name.localeCompare(b.name));
  const selected = (p: typeof tools[number]) => p.selected && !local?.excluded.has(p.id);
  const searching = !!(state.search && current?.webSearch);
  const count = tools.filter(selected).length + Number(searching);

  return <Popover.Root>
    <Popover.Trigger className="toolbar-button ext-tools-trigger" title={t("AI integrations")}>
      {searching && state.enabled ? <Globe size={14} aria-hidden /> : <Wrench size={14} aria-hidden />} {t("Tools")} {state.enabled ? count : t("off")} <ChevronDown size={12} aria-hidden />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="ext-chat-position" align="end" side="bottom" sideOffset={5}>
        <Popover.Popup className="ext-chat-popover ext-chat-tools">
          <Popover.Title>
            <label>
              {t("Allow agent tool calls")}
              <Switch aria-label={t("Allow agent tool calls")} aria-describedby={scopeId}
                checked={state.enabled} disabled={busy}
                onCheckedChange={value => update(agentRequest("enable", value))} />
            </label>
          </Popover.Title>
          <p id={scopeId}>
            {t("Applies to all chats and profiles.")}
            {!state.enabled && <> {t("Selected plugins can share private data with your model.")}</>}
          </p>
          {state.enabled && current && <div className="ext-tool-list ext-tool-search">
            {state.search ? <label>
              <Globe size={16} aria-hidden/>
              <span title={state.search.host}>{t("Web Search")}</span>
              <Switch checked={searching} disabled={busy || !!current.busy || local?.busy} aria-label={t("Web Search")}
                onCheckedChange={value => dispatch({ type: "action", actionId: "chat.search", itemId: current.id, payload: value })}/>
            </label> : <button type="button" onClick={() => void commands.openPreferences("ai_tools")
              .catch(reason => setSettingsError(String(reason)))}>
              <Globe size={16} aria-hidden/>{t("Set up Web Search…")}
            </button>}
          </div>}
          {state.enabled && tools.length > 0 && (
            <div className="ext-tool-list">
              {local && <p>{t("This conversation only")}</p>}
              {tools.map(p => (
                <label key={p.id} data-off={!selected(p) || undefined}>
                  <PluginIcon pluginId={p.id} icon={p.icon} />
                  <span title={p.name}>{p.name}</span>
                  <Switch aria-label={p.name} checked={selected(p)} disabled={busy || local?.busy}
                    onCheckedChange={value => local ? local.toggle(p.id, value) : update(agentRequest("integration", value, p))} />
                </label>
              ))}
            </div>
          )}
          {settingsError && <p role="alert">{settingsError}</p>}
          {error && <p role="alert">{error}</p>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
