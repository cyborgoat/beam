/** Declarative desktop cards. A widget has no command RPC channel. */
export type WidgetSpec = {
  id: string;
  title: string;
  description: string;
} & ({storageKey:string;source?:never} | {source:{kind:"workspace"; flags:string[]};storageKey?:never});
export interface WorkspaceWidgetIndex {
  connected: boolean;
  watching: boolean;
  items: { id: string; title: string; modified: number; flags: string[] }[];
}
export interface WidgetLink {
  label: string;
  commandId: string;
  argument?: string;
}
export interface WidgetRow {
  /** Short aligned label with an optional #RRGGBB marker. Requires rowLeading. */
  leading?: { label: string; color?: string };
  id: string;
  title: string;
  detail?: string;
  urgent?: boolean;
  open?: WidgetLink;
  complete?: { label: string; confirm?: string };
}
export interface WidgetMenu {
  id: string;
  label: string;
  options: { value: string; label: string }[];
  /** An empty filter selects everything. Sort menus select exactly one option. */
  selected: string[];
}
export type WidgetControl = (WidgetMenu & { kind: "filter"; allLabel: string }) | (WidgetMenu & { kind: "sort" });
export interface WidgetView {
  /** Civil month grid. Only day links can open commands. */
  month?: { value: string; days: { date: string; colors: string[]; open: WidgetLink }[] };
  controls?: WidgetControl[];
  summary?: string;
  text?: string;
  /** Fraction from 0 to 1. */
  progress?: number;
  rows?: WidgetRow[];
  /** Collapsible rows from this zero-based index in the full list. Requires context.trailingSection. */
  trailingSection?: { label: string; start: number };
  hasMore?: boolean;
  primary?: WidgetLink;
  secondary?: WidgetLink;
  /** Local calendar changes should be computed by the plugin. */
  refreshAt?: number;
}
export interface WidgetContext {
  rowLeading?: boolean;
  trailingSection?: boolean;
  /** YYYY-MM, supplied when browsing away from this month. */
  month?: string;
  /** Stored per card. Omitted on hosts without footer menus. */
  selections?: Readonly<Record<string, string[]>>;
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
