import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";
import "./calendar.css";
import { Button } from "./controls";

export function civilDate(date: Date) {
  return [date.getFullYear().toString().padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function Calendar({ value, marked, onChange }: {
  value: string; marked: Set<string>; onChange: (value: string) => void;
}) {
  const selected = new Date(value + "T12:00:00");
  return <div className="ui-calendar">
    <DayPicker mode="single" required showOutsideDays fixedWeeks autoFocus
      month={selected} selected={selected} onSelect={day => onChange(civilDate(day))}
      onMonthChange={month => onChange(civilDate(month))}
      modifiers={{ marked: date => marked.has(civilDate(date)) }}
      modifiersClassNames={{ marked: "ui-marked" }} />
    <Button variant="ghost" onClick={() => onChange(civilDate(new Date()))}>Today</Button>
  </div>;
}
