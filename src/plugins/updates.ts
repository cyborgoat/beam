import { t } from "../i18n.ts";
import type { CatalogPlugin_Serialize as Entry, ModuleInfo, PluginUpdateReport } from "../bindings";

// Reserve synchronously so rapid clicks and Update All cannot start the same
// download before React has rendered the disabled button.
export function reserveDownloads(active: Set<string>, requested: Entry[]) {
  return requested.filter(({ id }) => {
    if (active.has(id)) return false;
    active.add(id);
    return true;
  });
}

function isPluginUpdate(item: ModuleInfo, entry: Entry) {
  return item.source !== "builtin" && (item.id === entry.id || item.id === entry.previousId) &&
    entry.action === "Update" && item.version !== entry.version;
}

// Always derive the batch from the full installed list, independent of the active tab and search.
export function availableUpdates(modules: ModuleInfo[], catalog: Entry[]) {
  const installed = new Map(modules.map(item => [item.id, item]));
  const updates = new Map<string, Entry>();
  for (const entry of catalog) {
    const local = installed.get(entry.id) ?? (entry.previousId && installed.get(entry.previousId));
    if (local && isPluginUpdate(local, entry)) updates.set(local.id, entry);
  }
  return updates;
}

export function updateSummary(entries: Entry[], { updated, skipped, failures }: Omit<PluginUpdateReport, "settings">) {
  const failed = entries.filter(entry => Object.hasOwn(failures, entry.id))
    .map(({ id, name }) => ({ id, name, message: failures[id] }));
  const parts = [t("{0} updated", updated)];
  if (skipped) parts.push(t("{0} skipped", skipped));
  if (failed.length) parts.push(t("{0} failed", failed.length));
  return { label: parts.join(" · "), failed };
}
