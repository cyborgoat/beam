import type { WidgetView } from "@beam/plugin-sdk";

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, length: number): v is string => typeof v === "string" && !!v.trim() && v.length <= length;
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
const link = (v: unknown) => v === undefined || object(v) && only(v, ["label", "commandId", "argument"]) && text(v.label, 64) &&
  text(v.commandId, 40) && (v.argument === undefined || text(v.argument, 256));

export const pageSize = 40;

export function validCard(view: unknown): view is WidgetView {
  if (!object(view) || !only(view, ["summary", "text", "progress", "rows", "hasMore", "primary", "secondary", "refreshAt"]) ||
    !link(view.primary) || !link(view.secondary)) return false;
  if (view.summary !== undefined && !text(view.summary, 64)) return false;
  if (view.text !== undefined && !text(view.text, 480)) return false;
  if (view.refreshAt !== undefined && !Number.isSafeInteger(view.refreshAt)) return false;
  if (view.progress !== undefined && !(typeof view.progress === "number" && view.progress >= 0 && view.progress <= 1)) return false;
  if (view.hasMore !== undefined && typeof view.hasMore !== "boolean") return false;
  if (view.hasMore && (!Array.isArray(view.rows) || !view.rows.length)) return false;
  if (!view.rows) return view.rows === undefined && (view.text !== undefined || view.progress !== undefined);
  const seen = new Set<string>();
  return Array.isArray(view.rows) && view.rows.length <= pageSize && view.rows.every(row => {
    if (!object(row) || !only(row, ["id", "title", "detail", "urgent", "open", "complete"]) ||
      !text(row.id, 256) || seen.has(row.id) || !text(row.title, 512) || !link(row.open)) return false;
    seen.add(row.id);
    return (row.detail === undefined || text(row.detail, 64)) &&
      (row.urgent === undefined || typeof row.urgent === "boolean") &&
      (row.complete === undefined || object(row.complete) && only(row.complete, ["label", "confirm"]) && text(row.complete.label, 64) &&
        (row.complete.confirm === undefined || text(row.complete.confirm, 240)));
  });
}
