import type { CalendarView, ListSection } from "@beam/plugin-sdk";

export function sectionItems(section: ListSection) {
  return section.disclosure?.expanded === false ? [] : section.items;
}

// Rendering and keyboard selection must use exactly the same order.
export function calendarGroups(view: CalendarView) {
  const rows = view.agenda
    ? view.events.filter(event => event.date >= view.date).sort((a, b) => a.date.localeCompare(b.date))
    : view.events.filter(event => event.date === view.date);
  if (!view.completedSection) return { dated: rows, completed: [] };
  return { dated: rows.filter(row => !row.completed), completed: rows.filter(row => row.completed) };
}

export function calendarRows(view: CalendarView) {
  const { dated, completed } = calendarGroups(view);
  return view.completedSection?.disclosure.expanded ? dated.concat(completed) : dated;
}
