"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronRight, Copy, Menu, Search, X } from "lucide-react";
import type { SearchEntry } from "@/lib/documentation";

export function DocNavigation({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <aside className="docs-rail">
      <div className="docs-controls">
        <button type="button" className="docs-menu" aria-expanded={open} aria-controls="docs-index" onClick={() => setOpen(!open)}>
          <Menu size={16} aria-hidden="true" /> Topics
        </button>
        <DocSearch />
      </div>
      <nav id="docs-index" aria-label="Documentation" data-open={open}>{children}</nav>
    </aside>
  );
}

function DocSearch() {
  const modal = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [entries, setEntries] = useState<SearchEntry[]>();
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);

  async function showSearch() {
    const dialog = modal.current;
    if (!dialog || dialog.open) return;
    setQuery("");
    setSelected(0);
    dialog.showModal();
    field.current?.focus();
    if (entries) return;
    setError(false);
    try {
      const response = await fetch("/docs/search.json");
      if (!response.ok) throw new Error();
      setEntries(await response.json());
    } catch {
      setError(true);
    }
  }

  useEffect(() => {
    function open(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable]")) return;
      if (event.key === "/" || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        void showSearch();
      }
    }
    window.addEventListener("keydown", open);
    return () => window.removeEventListener("keydown", open);
  }, [entries]);

  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = (entries ?? []).map(entry => {
    const title = entry.title.toLowerCase();
    const body = (entry.page + " " + entry.text).toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (title.includes(term)) score += 5;
      else if (body.includes(term)) score += 1;
      else return { entry, score: -1 };
    }
    return { entry, score };
  }).filter(({ entry, score }) => score >= 0 && (terms.length || !entry.href.includes("#")))
    .sort((a, b) => b.score - a.score).slice(0, 15);

  function move(delta: number) {
    if (!results.length) return;
    const next = (selected + delta + results.length) % results.length;
    setSelected(next);
    document.getElementById("doc-result-" + next)?.scrollIntoView({ block: "nearest" });
  }

  return (
    <>
      <button type="button" className="docs-search" aria-haspopup="dialog" onClick={showSearch}>
        <Search size={16} aria-hidden="true" /> Search docs <kbd>/</kbd>
      </button>
      <dialog className="docs-dialog" ref={modal} aria-label="Search documentation" onClick={event => {
        if (event.target === modal.current) modal.current.close();
      }}>
        <div className="docs-query">
          <Search size={19} aria-hidden="true" />
          <input ref={field} role="combobox" aria-label="Search documentation" aria-expanded="true"
            aria-controls="docs-results" aria-autocomplete="list"
            aria-activedescendant={results.length ? "doc-result-" + selected : undefined}
            placeholder="Search guides and reference…" value={query} onChange={event => {
              setQuery(event.target.value);
              setSelected(0);
              document.getElementById("docs-results")?.scrollTo(0, 0);
            }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                move(event.key === "ArrowDown" ? 1 : -1);
              } else if (event.key === "Enter" && results[selected]) {
                modal.current?.close();
                window.location.assign(results[selected].entry.href);
              }
            }} />
          <button aria-label="Close search" type="button" onClick={() => modal.current?.close()}><X size={18} /></button>
        </div>
        <div id="docs-results" role="listbox" aria-label="Matching sections">
          {results.map(({entry}, i) => (
            <a key={entry.href} id={"doc-result-" + i} href={entry.href} role="option" tabIndex={-1} aria-selected={i === selected}
              onMouseMove={() => setSelected(i)} onClick={() => modal.current?.close()}>
              <span><small>{entry.page}</small>{entry.title}</span><ChevronRight size={16} aria-hidden="true" />
            </a>
          ))}
        </div>
        {!results.length && <p role="status">{error ? "Search couldn’t load. Close it and try again." : !entries ? "Loading guides…" : "No matches. Try a shorter phrase or browse the topics."}</p>}
      </dialog>
    </>
  );
}

export function CodeBlock({ children }: { children: ReactNode }) {
  const code = useRef<HTMLPreElement>(null);
  const [status, setStatus] = useState("Copy");
  useEffect(() => {
    if (status === "Copy") return;
    const timeout = window.setTimeout(() => setStatus("Copy"), 2200);
    return () => window.clearTimeout(timeout);
  }, [status]);
  return (
    <div className="docs-code">
      <pre ref={code} tabIndex={0}>{children}</pre>
      <button type="button" aria-live="polite" onClick={async () => {
        try {
          await navigator.clipboard.writeText(code.current?.textContent?.trimEnd() ?? "");
          setStatus("Copied");
        } catch { setStatus("Select text to copy"); }
      }}>
        {status === "Copied" ? <Check size={14} /> : <Copy size={14} />} {status}
      </button>
    </div>
  );
}
