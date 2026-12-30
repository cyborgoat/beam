import { memo, useCallback, useState } from "react";
import type { TransferField, TransferRow } from "@beam/plugin-sdk";
import { t } from "../i18n.ts";
import { ConfirmDialog } from "../ui/controls";
import { enqueue } from "./Review";

export type Selection = { move: boolean; rows: TransferRow[] };
type Props = Selection & {
  source: string;
  destination: string;
  skipped: number;
  fields: TransferField[];
  recheck: (rows: TransferRow[]) => Promise<string[]>;
};

export function reviewTransfer(props: Props, signal: AbortSignal) {
  return enqueue<Selection | undefined>(signal, undefined, done => <TransferReview {...props} done={done} />);
}

function TransferReview({ source, destination, move: initial, rows: items, fields, skipped, recheck, done }:
  Props & { done: (result?: Selection) => void }) {
  const [move, setMove] = useState(initial);
  const [rows, setRows] = useState(items);
  const [selected, select] = useState(() => items.map(r => !r.disabled && !r.unchecked));
  const [busy, setBusy] = useState(false);
  const [error, showError] = useState("");
  const change = useCallback((index: number, key: string, value: string) => {
    setRows(current => current.map((row, i) => i !== index ? row :
      { ...row, values: { ...row.values, [key]: value } }));
  }, []);
  const all = rows.every((r, i) => r.disabled || selected[i]);
  const chosen = rows.filter((r, i) => !r.disabled && selected[i]);
  const action = move ? t("Move") : t("Copy");
  const invalid = chosen.some(row => fields.some(f => f.type === "datetime-local" && !row.values[f.key]));
  async function confirm() {
    setBusy(true);
    try {
      const warnings = await recheck(chosen);
      if (warnings.some((warning, i) => warning !== (chosen[i].warning ?? ""))) {
        const next = new Map(chosen.map((row, i) => [row.id, warnings[i]]));
        setRows(rows.map(row => ({ ...row, warning: next.get(row.id) ?? row.warning })));
        showError(t("Warnings changed. Review the selection again."));
        return;
      }
      done({ move, rows: chosen });
    } catch {
      showError(t("Check the selected fields and remove duplicates."));
    } finally { setBusy(false); }
  }
  return <ConfirmDialog busy={busy} error={error} title={t("Review transfer")} initialFocus="cancel"
    description={move ? t("Remove selected originals from {0} after saving in {1}.", source, destination)
      : t("Keep originals in {0} and save copies in {1}.", source, destination)}
    neutral={!move} confirmLabel={action + " (" + chosen.length + ")"} confirmDisabled={!chosen.length || invalid}
    onCancel={() => done()} onConfirm={confirm}>
    <div className="transfer-options" inert={busy}>
      <select aria-label={t("Review transfer")} value={move ? "move" : "copy"} onChange={e => setMove(e.target.value === "move")}>
        <option value="move">{t("Move")}</option><option value="copy">{t("Copy")}</option>
      </select>
      {skipped > 0 && <span>{t("{0} skipped", skipped)}</span>}
      <button className="text-button" onClick={() => select(rows.map(r => !all && !r.disabled))}>
        {all ? t("Deselect all") : t("Select all")}
      </button>
    </div>
    <div className="agent-review" inert={busy} onKeyDown={e => { if (e.key === "Enter") e.stopPropagation(); }}>
      {rows.map((row, i) => {
        const title = row.values[fields[0].key];
        return <div className="agent-choice" key={row.id}>
          <input type="checkbox" aria-label={title} checked={selected[i]} disabled={row.disabled}
            onChange={() => select(selected.map((v, n) => i === n ? !v : v))}/>
          <ReviewRow row={row} original={items[i]} fields={fields} index={i} change={change}
            initiallyOpen={items.length === 1} />
        </div>;
      })}
    </div>
  </ConfirmDialog>;
}

// A scan can return thousands of rows. Keep edits in the parent selection,
// but only mount form controls while the corresponding row is expanded.
const ReviewRow = memo(function ReviewRow({ row, original, fields, index, initiallyOpen, change }: {
  row: TransferRow;
  original: TransferRow;
  fields: TransferField[];
  index: number;
  initiallyOpen: boolean;
  change: (index: number, key: string, value: string) => void;
}) {
  const [expanded, setExpanded] = useState(initiallyOpen);
  const title = fields[0].key;
  const summary = <>
    {row.values[title]}
    {original.values[title] !== row.values[title] && <span>{original.values[title]}</span>}
    <span>{fields.filter(f => f.type === "datetime-local").map(f =>
      row.values[f.key]?.replace("T", " ")).filter(Boolean).join(" → ")}</span>
  </>;
  return <div className="review-body">
    {row.disabled ? <div className="transfer-summary">{summary}</div> :
      <details open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
        <summary className="transfer-summary">{summary}</summary>
        {expanded && <div className="transfer-fields">{fields.map(f => {
          const props = {
            value: row.values[f.key] ?? "",
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
              change(index, f.key, e.target.value),
          };
          return <label key={f.key}>{f.label}
            {f.type === "select" ? <select {...props}>{f.options!.map(o =>
              <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              : f.type === "textarea" ? <textarea rows={4} {...props}/> : <input type={f.type} {...props}/>}
          </label>;
        })}</div>}
      </details>}
    {row.warning && <div className="review-warning">{row.warning}</div>}
  </div>;
});
