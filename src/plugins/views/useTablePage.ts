import { useMemo, useState } from "react";
import type { TableView } from "@beam/plugin-sdk";

export type TablePage = ReturnType<typeof useTablePage>;

export function useTablePage(view?: TableView) {
  type Page = { sort?: { id: string; desc: boolean }; index: number };
  const [pages, setPages] = useState(() => new Map<string, Page>());
  const key = view?.navigationKey ?? "";
  const { sort, index: requested } = pages.get(key) ?? { index: 0 };
  function update(page: Page) {
    setPages(previous => {
      const next = new Map(previous);
      next.set(key, page);
      if (next.size > 64) next.delete(next.keys().next().value!);
      return next;
    });
  }
  const size = view?.pageSize ?? 50;
  const count = Math.max(1, Math.ceil((view?.rows.length ?? 0) / size));
  const index = Math.min(count - 1, requested);
  const ordered = useMemo(() => {
    if (!view) return [];
    if (!sort) return view.rows;
    const collator = new Intl.Collator(undefined, { numeric: true });
    return [...view.rows].sort((a, b) => {
      const x = a.cells[sort.id] ?? "";
      const y = b.cells[sort.id] ?? "";
      const diff = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
      return sort.desc ? -diff : diff;
    });
  }, [view, sort]);
  const rows = useMemo(() => ordered.slice(index * size, (index + 1) * size), [ordered, index, size]);
  function order(id: string) {
    update({ sort: { id, desc: sort?.id === id && !sort.desc }, index: 0 });
  }
  return { rows, count, index, sort, go: (index: number) => update({ index, sort }), order };
}
