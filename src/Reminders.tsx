import { t, locale } from "./i18n.ts";
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Bell, Clock3, X } from "lucide-react";
import { commands, type Alert } from "./bindings";
import "./reminders.css";

export default function Reminders() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [error, setError] = useState<number>();
  useEffect(() => {
    let current = true;
    let received = false;
    const stop = listen<Alert[]>("beam://reminders", ({ payload }) => {
      received = true;
      setAlerts(payload);
    });
    void stop.then(() => commands.reminderList()).then(initial => {
      if (current && !received) setAlerts(initial);
    });
    return () => { current = false; void stop.then(unlisten => unlisten()); };
  }, []);

  function act(id: number, action: string) {
    setError(undefined);
    void commands.reminderAction(id, action).catch(() => setError(id));
  }

  // Keep mouse clicks from focusing the webview's buttons. Open requests focus explicitly.
  return <main className="reminder-stack" aria-live="polite" onMouseDown={event => event.preventDefault()}>
    {alerts.map(alert => {
      const dismiss = () => act(alert.id, "dismiss");
      const at = new Date(alert.at);
      const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
      const date = at.toDateString() === new Date().toDateString() ? "" :
        at.toLocaleDateString(locale, { month: "short", day: "numeric" }) + " · ";
      return <article className="reminder" key={alert.id}>
        <header><Bell size={14} /><span>{alert.plugin}</span>
          <time dateTime={alert.at}>{date}{time}</time>
          <button title={t("Dismiss")} aria-label={t("Dismiss")} onClick={dismiss}><X size={15} /></button>
        </header>
        <strong title={alert.title}>{alert.title}</strong>
        <span>{error === alert.id ? t("Couldn’t update reminder. Try again.") : alert.subtitle}</span>
        <footer>
          <button onClick={() => act(alert.id, "open")}>{t("Open task")}</button>
          <button onClick={() => act(alert.id, "snooze")}><Clock3 size={13} /> {t("Snooze 10 min")}</button>
          <button onClick={dismiss}>{t("Dismiss")}</button>
        </footer>
      </article>;
    })}
  </main>;
}
