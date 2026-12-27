import { useEffect, useRef, useState } from "react";
import { Check, Copy, CircleAlert } from "lucide-react";
import { t } from "../../i18n.ts";

export function CopyButton({ source, label = t("Copy") }: { source: string; label?: string }) {
  const [result, setResult] = useState<"ok" | "failed">();
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(source);
      setResult("ok");
    } catch { setResult("failed"); }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setResult(undefined), 1800);
  }
  const text = result ? t(result === "ok" ? "Copied" : "Copy failed") : label;
  const Icon = result ? result === "ok" ? Check : CircleAlert : Copy;
  return <button type="button" aria-label={text} title={text} onClick={copy}>
    <Icon size={13} aria-hidden />
    <span aria-live="polite">{text}</span>
  </button>;
}
