import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { commands, type CatalogPlugin_Serialize, type PluginNotification } from "../bindings";

// Settings already fetches the catalog. Share its artwork with the launcher
// without a network request on startup or when the user types.
const key = "beam.catalogIcons.v1";
const changed = "beam:catalog-icons";
type Artwork = Pick<CatalogPlugin_Serialize, "id" | "icon" | "iconWebp">;

function readIcons(): Artwork[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

let icons = readIcons();
let installed = new Map<string, Artwork>();
let request = 0;

// Local archives can be replaced without a version change. Keep their validated
// artwork separate so a background catalog refresh cannot overwrite it.
async function refreshInstalled() {
  const sequence = ++request;
  const entries = await commands.installedPluginArtwork().catch(() => undefined);
  if (!entries || sequence !== request) return;
  installed = new Map(entries.map(entry => [entry.id, entry]));
  window.dispatchEvent(new Event(changed));
}

void listen<PluginNotification>("beam://plugins-changed", ({ payload }) => {
  if (["installed", "removed", "restored", "changed"].includes(payload.kind)) void refreshInstalled();
}).then(refreshInstalled, refreshInstalled);

export function cacheCatalogIcons(entries: Artwork[]) {
  icons = entries.filter(entry => entry.iconWebp).map(({ id, icon, iconWebp }) => ({ id, icon, iconWebp }));
  try {
    localStorage.setItem(key, JSON.stringify(icons));
  } catch {
    // The current window can still use the artwork if storage is unavailable.
  }
  window.dispatchEvent(new Event(changed));
}

window.addEventListener("storage", event => {
  if (event.key !== key && event.key !== null) return;
  icons = readIcons();
  window.dispatchEvent(new Event(changed));
});

function subscribe(notify: () => void) {
  window.addEventListener(changed, notify);
  return () => window.removeEventListener(changed, notify);
}

export function useCatalogIcon(id: string | undefined, icon: string) {
  return useSyncExternalStore(subscribe, () => {
    if (!id) return undefined;
    const local = installed.get(id);
    if (local?.icon === icon) return local.iconWebp;
    return icons.find(row => row?.id === id && row.icon === icon)?.iconWebp;
  });
}
