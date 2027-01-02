import type { PluginView } from "@beam/plugin-sdk";
import type { ToolRun } from "../ai/broker";
import type { PluginBundle } from "../bindings";

export function loading(generation = 0, bundle: PluginBundle | null = null) {
  return { generation, bundle, view: null as PluginView | null, windowView: null as PluginView | null,
    acknowledgedEvent: 0, error: "", stopped: false, runs: new Map<string, ToolRun>() };
}

type State = ReturnType<typeof loading>;

export function sessionRender(s: State, view: PluginView, acknowledgedEvent = s.acknowledgedEvent, inline = false) {
  // A window transfer checkpoints the new document while the launcher keeps its list.
  const separate = inline && s.bundle?.presentation && view.tab?.openInWindow;
  return { ...s, acknowledgedEvent, error: "", view: separate ? s.view : view, windowView: separate ? view : null };
}

export function sessionError(s: State, error: string, acknowledgedEvent = s.acknowledgedEvent, fatal = false, keepView = false) {
  if (fatal && !keepView) return { ...loading(s.generation + 1, s.bundle), error };
  return { ...s, acknowledgedEvent, error, stopped: fatal };
}
