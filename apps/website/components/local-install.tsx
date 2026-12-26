"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { useState } from "react";

export function LocalInstall({ locale = "en", id }: LanguageProps & { id: string }) {
  const t = translator(locale);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  async function install() {
    setPending(true);
    setMessage("");
    try {
      const result = await fetch("http://127.0.0.1:2326/__beam/install?id=" + encodeURIComponent(id), {
        method: "POST",
        signal: AbortSignal.timeout(5000),
      });
      if (!result.ok) throw new Error();
      setMessage(t("Check Beam for the installation result."));
    } catch {
      setMessage(t("Start pnpm tauri dev and open this site on localhost:3000, then retry."));
    } finally {
      setPending(false);
    }
  }

  return <div>
    <button className="inline-flex h-11 cursor-pointer items-center rounded-lg bg-primary px-5 text-primary-foreground transition-colors hover:bg-primary/90"
      disabled={pending} onClick={install}>{pending ? t("Opening Beam…") : t("Install in Beam")}</button>
    {message && <p className="mt-2 max-w-xs text-sm" role="status">{message}</p>}
  </div>;
}
