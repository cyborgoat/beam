import type { CalendarView } from "@beam/plugin-sdk";
import { Calendar } from "../../ui/calendar";
import type { Dispatch, Run } from "../components/ViewTools";
import { ListBody } from "./ListView";

export default function CalendarBody({ view, selectedIndex, dispatch, select, run }: {
  view: CalendarView; selectedIndex: number; dispatch: Dispatch; select: (id: string) => void; run: Run;
}) {
  const title = new Date(view.date + "T12:00:00").toLocaleDateString(undefined,
    { weekday: "long", day: "numeric", month: "long" });
  const items = view.events.filter(event => event.date === view.date).map(event => ({
    ...event, meta: event.time ?? event.meta ?? "All day", metaColor: event.color ?? event.metaColor,
  }));
  return <div className="ext-calendar">
    <Calendar value={view.date} marked={new Set(view.events.map(e => e.date))}
      onChange={value => { if (value !== view.date) dispatch({ type: "date_change", value }); }} />
    <ListBody view={{ kind: "list", title, sections: items.length ? [{ id: view.date, title, items }] : [],
      emptyState: { title, description: "No events" } }}
      selectedIndex={selectedIndex} onSelect={select} onAction={run} />
  </div>;
}
