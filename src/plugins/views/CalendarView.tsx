import { t, locale } from "../../i18n.ts";
import type { CalendarView, ListSection } from "@beam/plugin-sdk";
import { Calendar } from "../../ui/calendar";
import type { Dispatch, Run } from "../components/ViewTools";
import { ListBody } from "./ListView";
import type { RowModifiers } from "../batchSelection";
import { calendarGroups } from "./calendarRows";

const palette: Record<string, string> = { blue: "#508ef5", purple: "#a677e8", red: "#e45a5a", green: "#32b480", amber: "#dc972c" };
const dayLabel = () => new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "short" });
const heading = (date: string) => dayLabel().format(new Date(date + "T12:00:00"));

export default function CalendarBody({ view, selectedIndex, selectedIds, changedIds, dispatch, select, run }: {
  view: CalendarView; selectedIndex: number; dispatch: Dispatch; select: (id: string, keys?: RowModifiers) => void; run: Run;
  selectedIds?: ReadonlySet<string>; changedIds?: ReadonlySet<string>;
}) {
  const counts = new Map<string, number>();
  const colors = new Map<string, string>();
  for (const event of view.events) {
    counts.set(event.date, (counts.get(event.date) ?? 0) + 1);
    if (event.color && !colors.has(event.date)) colors.set(event.date, palette[event.color] ?? "var(--accent)");
  }
  const sections: ListSection[] = [];
  const { dated, completed } = calendarGroups(view);
  for (const event of dated) {
    if (sections.at(-1)?.id !== event.date) sections.push({ id: event.date, title: heading(event.date), items: [] });
    sections.at(-1)!.items.push({ ...event, meta: event.time ?? event.meta ?? (view.agenda ? undefined : t("All day")),
      metaColor: event.color ?? event.metaColor });
  }
  if (view.completedSection && completed.length) {
    sections.push({ id: "completed", title: view.completedSection.title, disclosure: view.completedSection.disclosure,
      items: completed.map(event => ({ ...event, meta: [heading(event.date), event.time].filter(Boolean).join(" · ") })) });
  }
  return <div className="ext-calendar">
    <Calendar colors={colors} value={view.date} marked={new Set(counts.keys())} counts={view.showCounts ? counts : undefined}
      onChange={value => { if (value !== view.date) dispatch({ type: "date_change", value }); }} />
    <ListBody view={{ kind: "list", title: view.title, sections,
      emptyState: { title: heading(view.date), description: view.agenda ? t("Nothing scheduled from this date") : t("No events") } }}
      selectedIndex={selectedIndex} selectedIds={selectedIds} changedIds={changedIds} onSelect={select} onAction={run} />
  </div>;
}
