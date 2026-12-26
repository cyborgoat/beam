import { t } from "../../i18n.ts";
import type { TableView } from "@beam/plugin-sdk";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../../ui/controls";
import type { Run } from "../components/ViewTools";
import type { TablePage } from "./useTablePage";

function Trend({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const range = Math.max(...values) - low || 1;
  const points = values.map((y, i) => [i * 80 / (values.length - 1), 19 - 18 * (y - low) / range].join(",")).join(" ");
  return <svg width="80" height="20" role="img" aria-label={values.join(", ")}>
    <polyline points={points} stroke="var(--accent)" fill="none" strokeWidth="1.5" />
  </svg>;
}

export default function TableBody({ view, page, selectedIndex, select, run }: {
  view: TableView; page: TablePage; selectedIndex: number; select: (id: string) => void; run: Run;
}) {
  const trends = view.rows.some(r => r.trend?.length);
  return <>
    <div className="ext-scroll ext-table">
      <table aria-label={view.title}>
        <thead><tr>{view.columns.map(c => <th key={c.id} style={{ textAlign: c.align, minWidth: c.width }}
          aria-sort={page.sort?.id !== c.id ? "none" : page.sort.desc ? "descending" : "ascending"}>
          <button onClick={() => page.order(c.id)}>{c.label} {page.sort?.id === c.id && (page.sort.desc ? "↓" : "↑")}</button>
        </th>)}{trends && <th>{t("Trend")}</th>}</tr></thead>
        <tbody>{page.rows.map((row, index) => <tr key={row.id} data-list-id={row.id} aria-current={index === selectedIndex}
          id={"beam-ext-option-" + index} onClick={() => select(row.id)}
          onDoubleClick={() => {
            const action = row.openAction ?? row.primaryAction ?? row.actions?.[0];
            if (action) run(action, row.id);
          }}>
          {view.columns.map(c => <td key={c.id} style={{ textAlign: c.align }}>
            {Object.hasOwn(row.cells, c.id) ? row.cells[c.id] : ""}
          </td>)}
          {trends && <td><Trend values={row.trend ?? []} /></td>}
        </tr>)}</tbody>
      </table>
    </div>
    {page.count > 1 && <div className="ext-pagination">
      <Button aria-label={t("Previous page")} disabled={!page.index} onClick={() => page.go(page.index - 1)}><ChevronLeft size={14} /></Button>
      {page.index + 1} / {page.count}
      <Button aria-label={t("Next page")} disabled={page.index + 1 === page.count} onClick={() => page.go(page.index + 1)}><ChevronRight size={14} /></Button>
    </div>}
  </>;
}
