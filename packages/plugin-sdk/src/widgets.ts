/** Declarative desktop cards. A widget has no command RPC channel. */
export interface WidgetSpec {
  id: string;
  title: string;
  description: string;
  /** A plugin-owned record, or "beam:notes-index" for read-only NoteWidgetIndex JSON with notes:folder. */
  storageKey: string;
}
export interface NoteWidgetIndex {
  connected: boolean;
  watching: boolean;
  items: { id: string; title: string; modified: number; pinned: boolean }[];
}
export interface WidgetLink {
  label: string;
  commandId: string;
  argument?: string;
}
export interface WidgetRow {
  id: string;
  title: string;
  detail?: string;
  urgent?: boolean;
  open?: WidgetLink;
  complete?: { label: string; confirm?: string };
}
export interface WidgetView {
  summary?: string;
  text?: string;
  /** Fraction from 0 to 1. */
  progress?: number;
  rows?: WidgetRow[];
  hasMore?: boolean;
  primary?: WidgetLink;
  secondary?: WidgetLink;
  /** Local calendar changes should be computed by the plugin. */
  refreshAt?: number;
}
export interface WidgetContext {
  record: string | null;
  preferences: Readonly<Record<string, string>>;
  size: "small" | "medium";
  /** Absent on hosts that only show a fixed number of rows. */
  page?: { offset: number; limit: number };
}
export interface WidgetDefinition {
  render(context: WidgetContext): WidgetView;
  /** Return the updated record. Beam checks the original value before committing. */
  complete?(context: WidgetContext, rowId: string): string;
}

export function defineWidget(id: string, widget: WidgetDefinition) {
  globalThis.addEventListener?.("message", ({ data }: MessageEvent) => {
    if (data?.type !== "beam.widget" || data.id !== id) return;
    try {
      const result = data.rowId === undefined
        ? { view: widget.render(data.context) }
        : { record: widget.complete?.(data.context, data.rowId) };
      globalThis.postMessage({ type: "beam.widget.result", ...result });
    } catch {
      globalThis.postMessage({ type: "beam.widget.error" });
    }
  });
}
