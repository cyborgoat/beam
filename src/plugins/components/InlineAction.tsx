import type { ActionItem } from "@beam/plugin-sdk";
import { resolveIconGlyph } from "../../PluginIcon";

export function InlineAction({ action, run, disabled }: { action: ActionItem; disabled?: boolean; run: (action: ActionItem) => void }) {
  const Icon = action.icon && resolveIconGlyph(action.icon);
  return <button type="button" disabled={disabled} className={Icon ? "icon-button" : "text-button"}
    data-destructive={action.style === "destructive" || undefined}
    title={action.label} aria-label={action.label} onDoubleClick={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation();
      if (event.detail <= 1) run(action);
    }}>
    {Icon ? <Icon size={15} fill={action.icon === "star-filled" ? "currentColor" : "none"} /> : action.label}
  </button>;
}
