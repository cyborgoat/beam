import { t } from "../../i18n.ts";
import { useLayoutEffect, useRef } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { parseChecklist, type ChecklistItem } from "@beam/plugin-sdk";

export function Checklist({ value, label, placeholder, onChange }: {
  value: string; label: string; placeholder?: string; onChange(value: string): void;
}) {
  const rows = parseChecklist(value);
  const root = useRef<HTMLFieldSetElement>(null);
  const focus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focus.current === null) return;
    const inputs = root.current?.querySelectorAll<HTMLInputElement>("input[type=text]");
    (inputs?.[focus.current] ?? root.current?.querySelector<HTMLButtonElement>(".checklist-add"))?.focus();
    focus.current = null;
  }, [value]);

  function commit(next: ChecklistItem[], index?: number) {
    if (index !== undefined) focus.current = Math.max(0, index);
    onChange(JSON.stringify(next));
  }
  function add(index: number) {
    if (rows.length >= 100) return;
    rows.splice(index, 0, { id: crypto.randomUUID(), title: "", completed: false });
    commit(rows, index);
  }
  function move(index: number, to: number) {
    if (to < 0 || to >= rows.length) return;
    rows.splice(to, 0, ...rows.splice(index, 1));
    commit(rows, to);
  }
  function remove(index: number) {
    commit(rows.filter((_, i) => i !== index), index - 1);
  }
  return <fieldset className="ext-checklist" ref={root}>
    <legend>{label} {rows.length > 0 && <span>{rows.filter(r => r.completed).length}/{rows.length}</span>}</legend>
    {rows.map((row, index) => <div key={row.id}>
      <input type="checkbox" className="ext-color-green" checked={row.completed} aria-label={t("Complete ") + (row.title || index + 1)}
        onChange={e => { row.completed = e.target.checked; commit(rows); }} />
      <input type="text" value={row.title} maxLength={200} placeholder={placeholder}
        aria-label={label + " " + (index + 1)}
        onChange={e => { row.title = e.target.value; commit(rows); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return;
          if (e.key === "Enter") { e.preventDefault(); if (row.title.trim()) add(index + 1); }
          else if (e.key === "Backspace" && !row.title) { e.preventDefault(); remove(index); }
          else if (e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault(); move(index, index + (e.key === "ArrowUp" ? -1 : 1));
          }
        }} />
      <button type="button" tabIndex={-1} title={t("Move up")} disabled={!index} onClick={() => move(index, index-1)}><ArrowUp size={13} /></button>
      <button type="button" tabIndex={-1} title={t("Move down")} disabled={index === rows.length-1} onClick={() => move(index, index+1)}><ArrowDown size={13} /></button>
      <button type="button" title={t("Remove")} aria-label={t("Remove ") + (row.title || index + 1)} onClick={() => remove(index)}><X size={14} /></button>
    </div>)}
    {rows.length < 100 && <button type="button" className="checklist-add" onClick={() => add(rows.length)}>
      <Plus size={14} />{placeholder || t("Add item")}</button>}
  </fieldset>;
}
