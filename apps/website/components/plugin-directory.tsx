"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { Search } from "lucide-react";
import { useState, type ReactNode } from "react";

type Entry = { id: string; searchText: string; row: ReactNode };

export function PluginDirectory({ locale = "en", entries }: LanguageProps & { entries: Entry[] }) {
  const t = translator(locale);
  const [query, setQuery] = useState("");
  if (!entries.length) {
    return <p className="mt-6 text-muted-foreground">{t("No plugins are available right now. Please check back later.")}</p>;
  }

  const term = query.trim().toLowerCase();
  const results = term ? entries.filter(entry => entry.searchText.includes(term)) : entries;

  return (
    <>
      <label className="mt-6 flex items-center gap-3 rounded-xl border border-border bg-surface px-4 focus-within:outline-2 focus-within:outline-offset-2">
        <Search size={18} aria-hidden="true" className="shrink-0 text-muted-foreground" />
        <input type="search" aria-label={t("Search plugins, commands and widgets")} placeholder={t("Search plugins, commands and widgets")}
          className="h-12 min-w-0 flex-1 outline-none placeholder:text-muted-foreground"
          value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <p role="status" className={results.length ? "sr-only" : "mt-6 text-muted-foreground"}>
        {results.length
          ? t(results.length === 1 ? "{0} plugin" : "{0} plugins", results.length)
          : t("No plugins found. Try a different name or command.")}
      </p>
      {results.length > 0 && (
        <ul className="mt-6 divide-y divide-border border-y border-border">
          {results.map(({ id, row }) => <li key={id}>{row}</li>)}
        </ul>
      )}
    </>
  );
}
