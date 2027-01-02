import type { WidgetControl, WidgetView } from "@beam/plugin-sdk";

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, length: number): v is string => typeof v === "string" && !!v.trim() && v.length <= length;
const color = (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
const link = (v: unknown) => v === undefined || object(v) && only(v, ["label", "commandId", "argument"]) && text(v.label, 64) &&
  text(v.commandId, 40) && (v.argument === undefined || text(v.argument, 256));

export const pageSize = 40;

function validControls(value: unknown) {
  if (!Array.isArray(value) || value.length > 2) return false;
  const ids = new Set<string>();
  return value.every(c => {
    if (!object(c) || !only(c, ["kind", "label", "id", "options", "selected", "allLabel"]) ||
        !text(c.id, 64) || ids.has(c.id) || !text(c.label, 64) ||
        !Array.isArray(c.options) || c.options.length > 1000 || !Array.isArray(c.selected)) return false;
    ids.add(c.id);
    if (c.kind === "filter" ? !text(c.allLabel, 64) : c.kind !== "sort" || c.selected.length !== 1) return false;
    const values = new Set<string>();
    for (const o of c.options) {
      if (!object(o) || !only(o, ["value", "label"]) || !text(o.value, 256) ||
          values.has(o.value) || !text(o.label, 256)) return false;
      values.add(o.value);
    }
    return c.selected.every(v => values.delete(v));
  });
}

export function choose(control: WidgetControl, index: number) {
  if (control.kind === "filter" && index === 0) return [];
  const option = control.options[control.kind === "filter" ? index - 1 : index];
  if (!option) return;
  if (control.kind === "sort") return [option.value];
  return control.selected.includes(option.value)
    ? control.selected.filter(v => v !== option.value)
    : [...control.selected, option.value];
}

export function validCard(view: unknown): view is WidgetView {
  if (!object(view) || !only(view, ["month", "summary", "text", "progress", "rows", "trailingSection", "hasMore", "primary", "secondary", "refreshAt", "controls"]) ||
    !link(view.primary) || !link(view.secondary)) return false;
  if (view.controls !== undefined && !validControls(view.controls)) return false;
  if (view.summary !== undefined && !text(view.summary, 64)) return false;
  if (view.text !== undefined && !text(view.text, 480)) return false;
  if (view.refreshAt !== undefined && !Number.isSafeInteger(view.refreshAt)) return false;
  if (view.progress !== undefined && !(typeof view.progress === "number" && view.progress >= 0 && view.progress <= 1)) return false;
  if (view.hasMore !== undefined && typeof view.hasMore !== "boolean") return false;
  if (view.hasMore && (!Array.isArray(view.rows) || !view.rows.length)) return false;
  const section = view.trailingSection;
  if (section !== undefined && (!Array.isArray(view.rows) || !view.rows.length ||
      !object(section) || !only(section, ["label", "start"]) || !text(section.label, 64) ||
      typeof section.start !== "number" || !Number.isSafeInteger(section.start) || section.start < 0)) return false;
  if (view.month !== undefined) {
    const m = view.month;
    if (!object(m) || !only(m, ["value", "days"]) || typeof m.value !== "string" ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(m.value) || !Array.isArray(m.days) ||
        view.rows || view.text || view.progress !== undefined || view.hasMore) return false;
    const start = new Date(m.value + "-01T12:00:00");
    const count = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    return m.days.length === count && m.days.every((day, index) =>
      object(day) && only(day, ["date", "colors", "open"]) &&
      day.date === m.value + "-" + String(index + 1).padStart(2, "0") &&
      !!day.open && link(day.open) && Array.isArray(day.colors) && day.colors.length <= 3 &&
      day.colors.every(color));
  }
  if (!view.rows) return view.rows === undefined && (view.text !== undefined || view.progress !== undefined);
  const seen = new Set<string>();
  return Array.isArray(view.rows) && view.rows.length <= pageSize && view.rows.every(row => {
    if (!object(row) || !only(row, ["id", "title", "leading", "detail", "urgent", "open", "complete"]) ||
      !text(row.id, 256) || seen.has(row.id) || !text(row.title, 512) || !link(row.open)) return false;
    if (row.leading !== undefined && (!object(row.leading) || !only(row.leading, ["label", "color"]) ||
      !text(row.leading.label, 16) || row.leading.color !== undefined && !color(row.leading.color))) return false;
    seen.add(row.id);
    return (row.detail === undefined || text(row.detail, 64)) &&
      (row.urgent === undefined || typeof row.urgent === "boolean") &&
      (row.complete === undefined || object(row.complete) && only(row.complete, ["label", "confirm"]) && text(row.complete.label, 64) &&
        (row.complete.confirm === undefined || text(row.complete.confirm, 240)));
  });
}
