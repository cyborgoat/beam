import { useSyncExternalStore } from "react";
import type { CatalogPlugin_Serialize } from "../bindings";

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
  return useSyncExternalStore(subscribe, () =>
    id ? icons.find(row => row?.id === id && row.icon === icon)?.iconWebp : undefined);
}
