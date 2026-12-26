import { t } from "../i18n.ts";
import { useEffect, useRef, useState } from "react";
import { watchWidgets } from "./watchWidgets";
import { Eye, EyeOff, Pin, PinOff } from "lucide-react";
import { commands, type WidgetChange, type WidgetControl } from "../bindings";
import type { ActionPanelEntry } from "../ActionPanel";
import { errorMessage } from "../preferences-client";

const empty: ActionPanelEntry[] = [];

// Only query the selected provider while its Actions panel is open.
export function useWidgetActions(
  plugin: string | undefined, revision: number | undefined,
  notify: (message: string) => void, onChange?: () => void,
): ActionPanelEntry[] {
  const [result, setResult] = useState<{ plugin: string; revision: number; cards: WidgetControl[] }>();
  const pending = useRef(Promise.resolve());
  useEffect(() => {
    setResult(undefined);
    if (!plugin || revision === undefined) return;
    return watchWidgets(() => commands.widgetControls(plugin, revision),
      cards => setResult({ plugin, revision, cards }), notify);
  }, [plugin, revision, notify]);

  if (!result || result.plugin !== plugin || result.revision !== revision) return empty;
  return result.cards.flatMap(card => {
    const run = (change: WidgetChange) => () => {
      onChange?.();
      // A second row can be toggled while the host is positioning the first.
      pending.current = pending.current.then(async () => {
        await commands.configureWidget(result.plugin, card.id, result.revision, change);
      }).catch(reason => notify(errorMessage(reason)));
    };
    const pinned = card.visible && card.pinned;
    return [{
      id: card.visibility_id, group: 97, widget: card, icon: card.visible ? EyeOff : Eye,
      label: t(card.visible ? "Hide {0} Widget" : "Show {0} Widget", card.title),
      run: run(card.visible ? "hide" : "show"),
    }, {
      id: card.pin_id, group: 97, widget: card, icon: pinned ? PinOff : Pin,
      label: t(pinned ? "Unpin {0} Widget" : card.visible ? "Pin {0} Widget on Top" : "Show and Pin {0} Widget on Top", card.title),
      run: run(pinned ? "unpin" : "pin"),
    }];
  });
}
