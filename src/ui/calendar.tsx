import { createContext, useContext } from "react";
import { DayButton, DayPicker, type DayButtonProps } from "react-day-picker";
import "react-day-picker/style.css";
import "./calendar.css";
import { Button } from "./controls";

export function civilDate(date: Date) {
  return [date.getFullYear().toString().padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

const Counts = createContext<Map<string, number> | undefined>(undefined);
function CountedDay(props: DayButtonProps) {
  const count = useContext(Counts)?.get(civilDate(props.day.date));
  if (!count) return <DayButton {...props} />;
  return <DayButton {...props} aria-label={props["aria-label"] + ", " + count + (count === 1 ? " event" : " events")}>
    {props.children}<small>{count > 99 ? "99+" : count}</small>
  </DayButton>;
}

export function Calendar({ value, marked, counts, onChange }: {
  value: string; counts?: Map<string, number>; marked: Set<string>; onChange: (value: string) => void;
}) {
  const selected = new Date(value + "T12:00:00");
  return <div className="ui-calendar" data-counts={!!counts || undefined}>
    <Counts.Provider value={counts}>
      <DayPicker mode="single" required showOutsideDays fixedWeeks autoFocus
        month={selected} selected={selected} onSelect={day => onChange(civilDate(day))}
        onMonthChange={month => onChange(civilDate(month))}
        components={counts ? { DayButton: CountedDay } : undefined}
        modifiers={{ marked: date => marked.has(civilDate(date)) }}
        modifiersClassNames={{ marked: "ui-marked" }} />
    </Counts.Provider>
    <Button variant="ghost" onClick={() => onChange(civilDate(new Date()))}>Today</Button>
  </div>;
}
