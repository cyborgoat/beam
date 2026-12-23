import type { CalendarView } from "@beam/plugin-sdk";

// Rendering and keyboard selection must use exactly the same order.
export function calendarRows(view: CalendarView) {
  return view.agenda
    ? view.events.filter(event => event.date >= view.date).sort((a, b) => a.date.localeCompare(b.date))
    : view.events.filter(event => event.date === view.date);
}
