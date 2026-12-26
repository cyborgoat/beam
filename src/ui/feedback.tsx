import { t } from "../i18n.ts";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { ShortcutKeys } from "../ShortcutKeys";

export function useToast(duration: number, surface: "launcher" | "preferences" = "launcher") {
  const [toast, setToast] = useState<{ label: string; keys?: string[] }>();
  const timer = useRef<number | undefined>(undefined);
  const clearToast = useCallback(() => {
    window.clearTimeout(timer.current);
    setToast(undefined);
  }, []);
  const showToast = useCallback((label: string, keys?: string[]) => {
    window.clearTimeout(timer.current);
    setToast({ label, keys });
    timer.current = window.setTimeout(clearToast, duration);
  }, [clearToast, duration]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const preferences = surface === "preferences";
  const feedback = toast && (
    <span className={surface + "-toast"} role="status" title={toast.label}>
      <Check size={preferences ? 14 : 12} className={preferences ? "preferences-toast-icon" : undefined} aria-hidden="true" />
      <span>{toast.label}</span>
      {toast.keys && <ShortcutKeys keys={toast.keys} />}
    </span>
  );
  return { showToast, clearToast, feedback };
}

export function Notice({ children, plugin }: { children: ReactNode; plugin?: boolean }) {
  return <div className={plugin ? "notice ext-notice" : "notice"} role="alert">{children}</div>;
}

export function PluginLoading({ title }: { title: string }) {
  return <div className="empty-state ext-loading">
    <LoaderCircle size={18} className="spin" aria-hidden="true" />
    <p role="status">{t("Loading")} {title}…</p>
  </div>;
}
