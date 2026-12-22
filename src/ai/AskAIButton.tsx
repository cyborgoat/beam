import { ArrowRightToLine, LoaderCircle } from "lucide-react";
import { formatShortcut, mac } from "../shortcuts";
import "./askAI.css";

export const askShortcut = "mod+KeyJ";

export function AskAIButton({ onClick, expanded, busy, disabled }: {
  onClick: () => void;
  expanded?: boolean;
  busy?: boolean;
  disabled?: boolean;
}) {
  const launcher = expanded === undefined;
  const label = launcher ? "Quick AI" : "Ask AI";
  const shortcut = launcher ? "Tab" : formatShortcut(askShortcut);
  return <button type="button" className="ask-ai-button" aria-expanded={expanded}
    aria-keyshortcuts={launcher ? "Tab" : mac ? "Meta+J" : "Control+J"}
    disabled={disabled} title={(expanded ? "Collapse Quick AI" : label) + " · " + shortcut}
    onMouseDown={event => event.preventDefault()} onClick={onClick}>
    {busy && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
    {label}
    <kbd aria-hidden="true">{launcher ? <ArrowRightToLine size={13} strokeWidth={2.25} /> : shortcut}</kbd>
  </button>;
}
