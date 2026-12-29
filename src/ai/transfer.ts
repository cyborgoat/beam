import type { TransferField, TransferHandler, TransferRow } from "@beam/plugin-sdk";
import type { Provider } from "./access";

type Endpoint = { provider: Provider; transfer: TransferHandler };
export type Route = { source: Endpoint; destination: Endpoint };

export function transferRoutes(available: Map<Provider, TransferHandler>) {
  const routes = new Map<string, Route>();
  for (const [from, scan] of available) {
    if (from.transfer?.direction !== "source") continue;
    for (const [to, create] of available) {
      if (from.id === to.id || to.transfer?.direction !== "destination" || from.transfer.format !== to.transfer.format) continue;
      routes.set(from.id + "_to_" + to.id, {
        source: { provider: from, transfer: scan }, destination: { provider: to, transfer: create },
      });
    }
  }
  return routes;
}

export function transferDefinition(routes: Map<string, Route>) {
  return {
    type: "function",
    function: {
      name: "transfer_records",
      description: "Use alone for a reviewed move (default) or copy of all matching records. Scans every page locally. " +
        [...routes].map(([id, { source, destination }]) =>
          id + ": " + source.provider.name + " (" + source.provider.transfer!.description + ") → " +
          destination.provider.name + " (" + destination.provider.transfer!.description + ")").join(". "),
      parameters: { type: "object", properties: {
        route: { type: "string", enum: [...routes.keys()] },
        mode: { type: "string", enum: ["move", "copy"] },
      }, required: ["route"], additionalProperties: false },
    },
  };
}

const invalid = () => Error("Invalid transfer proposal");
const strings = (values: Record<string, string>) => values && Object.values(values).every(v => typeof v === "string");
function validFields(fields: TransferField[]) {
  return fields.length && fields.length <= 32 && new Set(fields.map(f => f.key)).size === fields.length &&
    fields.every(f => /^[a-zA-Z][\w-]{0,63}$/.test(f.key) && typeof f.label === "string" &&
      ["text", "textarea", "datetime-local", "select"].includes(f.type) &&
      (f.type !== "select" || (Array.isArray(f.options) && f.options.length && f.options.every(o =>
        typeof o.label === "string" && typeof o.value === "string"))));
}

// Keep private fields in the trusted host through preview. Neither IDs nor
// snapshot values belong in model context or chat history.
export async function previewTransfer({ source, destination }: Route, from: string | null, to: string | null,
  signal: AbortSignal) {
  const originals = new Map<string, TransferRow>();
  let skipped = 0;
  let cursor: string | undefined;
  const cursors = new Set<string>();
  do {
    signal.throwIfAborted();
    const page = await source.transfer({ phase: "scan", cursor }, from);
    if (!("rows" in page) || !Array.isArray(page.rows)) throw invalid();
    for (const row of page.rows) {
      if (!row.id || typeof row.id !== "string" || originals.has(row.id) || !strings(row.values) ||
          (row.privateValues && !strings(row.privateValues)) || originals.size >= 10000) throw invalid();
      originals.set(row.id, row);
    }
    if (Number.isSafeInteger(page.skipped)) skipped += page.skipped!;
    cursor = page.nextCursor;
    if (cursor) {
      if (typeof cursor !== "string" || cursors.has(cursor) || cursors.size >= 127) throw invalid();
      cursors.add(cursor);
    }
  } while (cursor);
  signal.throwIfAborted();
  const candidates = [...originals.values()].filter(r => !r.disabled).map(({ id, values }) => ({ id, values }));
  const result = await destination.transfer({ phase: "preview", rows: candidates }, to);
  if (!("rows" in result) || !result.fields || !validFields(result.fields) || result.rows.length !== candidates.length)
    throw invalid();
  const fields = result.fields;
  const rows = result.rows.map((r, i): TransferRow => {
    if (r.id !== candidates[i].id || !strings(r.values)) throw invalid();
    const original = originals.get(r.id)!;
    const values = { ...r.values, ...original.privateValues };
    if (Object.keys(values).some(key => !fields.some(f => f.key === key))) throw invalid();
    return { id: r.id, values, disabled: !!r.disabled, unchecked: !!(original.unchecked || r.unchecked),
      warning: [original.warning, r.warning].filter(Boolean).join(" · ") };
  });
  // Check edits without disclosing private fields for unconfirmed records.
  async function recheck(chosen: TransferRow[]) {
    const edited = chosen.map(({ id, values }) => {
      const privateKeys = Object.keys(originals.get(id)!.privateValues ?? {});
      return { id, values: Object.fromEntries(Object.entries(values).filter(([k]) => !privateKeys.includes(k))) };
    });
    const checked = await destination.transfer({ phase: "preview", rows: edited }, to);
    if (!("rows" in checked) || checked.rows.length !== edited.length) throw invalid();
    return checked.rows.map((row, i) => {
      if (row.id !== edited[i].id || row.disabled) throw invalid();
      return [originals.get(row.id)?.warning, row.warning].filter(Boolean).join(" · ");
    });
  }
  return { fields, rows: [...rows, ...[...originals.values()].filter(r => r.disabled)], skipped, recheck };
}

export async function transferEffects({ source, destination }: Route, from: string | null, to: string | null,
  rows: TransferRow[], move: boolean) {
  const ids = new Set(rows.map(r => r.id));
  if (!rows.length || rows.some(r => r.disabled) || ids.size !== rows.length) throw invalid();
  async function proposal(endpoint: Endpoint, before: string | null, phase: "remove" | "create") {
    const result = await endpoint.transfer({ phase, rows: phase === "create" ? rows : rows.map(({id}) => ({id, values: {}})) }, before);
    if (!("after" in result) || typeof result.after !== "string" || result.after === before ||
        !Array.isArray(result.affectedIds) || result.affectedIds.length !== rows.length ||
        new Set(result.affectedIds).size !== rows.length || result.affectedIds.some(id =>
          typeof id !== "string" || !id || (phase === "remove" && !ids.has(id)))) throw invalid();
    return { kind: "storage", key: endpoint.provider.transfer!.key, before, after: result.after,
      changeType: phase === "create" ? "create" : "delete", affectedIds: result.affectedIds, undoable: true };
  }
  const create = await proposal(destination, to, "create");
  const remove = move ? await proposal(source, from, "remove") :
    { kind: "guard", key: source.provider.transfer!.key, before: from };
  return { create, remove };
}
