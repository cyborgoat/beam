import { t, locale } from "../i18n.ts";
import { createContext, useContext, useState } from "react";
import { DayButton, DayPicker, MonthCaption, type DayButtonProps, type MonthCaptionProps } from "react-day-picker";
import { zhCN } from "react-day-picker/locale";
import "react-day-picker/style.css";
import "./calendar.css";
import { Button } from "./controls";

export function civilDate(date: Date) {
  return [date.getFullYear().toString().padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

const CalendarContext = createContext<{
  colors?: Map<string, string>; counts?: Map<string, number>; onChange: (date: string) => void;
} | null>(null);

function CalendarCaption({ children, ...props }: MonthCaptionProps) {
  const calendar = useContext(CalendarContext);
  return <MonthCaption {...props}>
    {children}
    <Button variant="ghost" onClick={() => calendar?.onChange(civilDate(new Date()))}>{t("Today")}</Button>
  </MonthCaption>;
}

function CountedDay(props: DayButtonProps) {
  const calendar = useContext(CalendarContext);
  const count = calendar?.counts?.get(civilDate(props.day.date));
  const color = calendar?.colors?.get(civilDate(props.day.date));
  if (!count) return <DayButton {...props} />;
  const label = count === 1 ? t("1 item") : t("{0} items", count);
  return <DayButton {...props} aria-label={`${props["aria-label"]}, ${label}`}
    style={color ? { ...props.style, "--dot-color": color } as React.CSSProperties : props.style}
    data-count-label={label} data-density={count <= 2 ? "low" : count <= 5 ? "medium" : "high"} />;
}

export function Calendar({ colors, value, marked, counts, onChange }: {
  colors?: Map<string, string>; value: string; counts?: Map<string, number>; marked: Set<string>; onChange: (value: string) => void;
}) {
  const selected = new Date(value + "T12:00:00");
  // Initial autofocus should not cover a neighboring date with a tooltip.
  const [keyboard, setKeyboard] = useState(false);
  return <div className="ui-calendar" data-counts={!!counts || undefined}
    data-keyboard={keyboard || undefined} onKeyDownCapture={() => setKeyboard(true)}
    onPointerMove={() => setKeyboard(false)} onPointerDown={() => setKeyboard(false)}>
    <CalendarContext.Provider value={{ colors, counts, onChange }}>
      <DayPicker locale={locale === "zh-CN" ? zhCN : undefined} mode="single" required showOutsideDays fixedWeeks autoFocus navLayout="after"
        month={selected} selected={selected} onSelect={day => onChange(civilDate(day))}
        onMonthChange={month => onChange(civilDate(month))}
        components={{ MonthCaption: CalendarCaption, DayButton: counts ? CountedDay : DayButton }}
        modifiers={{ marked: date => marked.has(civilDate(date)) }}
        modifiersClassNames={{ marked: "ui-marked" }} />
    </CalendarContext.Provider>
  </div>;
}
