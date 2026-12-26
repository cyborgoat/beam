import { t } from "../../i18n.ts";
import { X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

function inOneHour() {
  const next = new Date(Date.now() + 3_600_000);
  return new Date(next.getTime() - next.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function DateTimeInput({ id, label, value, onChange }: {
  id: string; label: string; value: string; onChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);

  // Keep partial native edits in place across unrelated form updates.
  useLayoutEffect(() => {
    if (input.current && input.current.value !== value) input.current.value = value;
  }, [value]);

  // Seed all segments before an edit so WebKit accepts time-first input.
  // Simply tabbing through the editor must leave an empty reminder unset.
  function startEditing(element: HTMLInputElement) {
    if (value || element.value || element.validity.badInput) return;
    element.value = inOneHour();
    onChange(element.value);
  }

  return <div className="ext-datetime">
    <input ref={input} id={id} type="datetime-local" defaultValue={value} required={!!value}
      className="ext-input ext-date-input"
      onPointerDown={event => {
        if (event.button === 0) startEditing(event.currentTarget);
      }}
      onKeyDown={event => {
        if (!event.metaKey && !event.ctrlKey && !event.altKey && /^(\d|ArrowUp|ArrowDown)$/.test(event.key)) {
          startEditing(event.currentTarget);
        }
      }}
      onChange={event => {
        if (event.target.value) onChange(event.target.value);
      }} />
    {value && <button type="button" className="icon-button" aria-label={t("Clear ") + label}
      title={t("Clear ") + label} onClick={() => {
        onChange("");
        input.current?.focus();
      }}><X size={14} /></button>}
  </div>;
}
