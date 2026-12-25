import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Eye, EyeOff, Pin, PinOff } from "lucide-react";
import { commands, type WidgetChange, type WidgetControl } from "../bindings";
import type { ActionPanelEntry } from "../ActionPanel";
import { errorMessage } from "../preferences-client";

const empty: ActionPanelEntry[] = [];

// Only query the selected provider while its Actions panel is open.
export function useWidgetActions(
  plugin: string | undefined, revision: number | undefined,
  close: () => void, notify: (message: string) => void,
): ActionPanelEntry[] {
  const [result, setResult] = useState<{ plugin: string; revision: number; cards: WidgetControl[] }>();
  useEffect(() => {
    setResult(undefined);
    if (!plugin || revision === undefined) return;
    let request = 0;
    let active = true;
    const refresh = async () => {
      const id = ++request;
      try {
        const cards = await commands.widgetControls(plugin, revision);
        if (active && request === id) setResult({ plugin, revision, cards });
      } catch (reason) {
        if (active) notify(errorMessage(reason));
      }
    };
    const stop = listen("beam://widgets-changed", refresh);
    void stop.then(refresh).catch(reason => { if (active) notify(errorMessage(reason)); });
    return () => { active = false; void stop.then(off => off()); };
  }, [plugin, revision, notify]);

  if (!result || result.plugin !== plugin || result.revision !== revision) return empty;
  return result.cards.flatMap(card => {
    const name = card.title + " Widget";
    const run = (change: WidgetChange, message: string) => () => {
      close();
      void commands.configureWidget(result.plugin, card.id, result.revision, change)
        .then(() => notify(message)).catch(reason => notify(errorMessage(reason)));
    };
    const prefix = "beam." + plugin + "/widget/" + card.id;
    const pinned = card.visible && card.pinned;
    return [{
      id: prefix + "/visibility", group: 97, icon: card.visible ? EyeOff : Eye,
      label: (card.visible ? "Hide " : "Show ") + name,
      run: card.visible ? run("hide", name + " hidden") : run("show", name + " shown"),
    }, {
      id: prefix + "/pin", group: 97, icon: pinned ? PinOff : Pin,
      label: pinned ? "Unpin " + name : (card.visible ? "Pin " : "Show and Pin ") + name + " on Top",
      run: pinned ? run("unpin", name + " unpinned") : run("pin", name + " pinned"),
    }];
  });
}
