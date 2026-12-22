// A failed preference read/write must never block editing the underlying data.
type Storage = {
  getJson<T>(key: string): Promise<T | null | undefined>;
  setJson(key: string, value: object): Promise<unknown>;
};
type ListPreference = { filter: string; showCompleted?: boolean | null; defaultCompleted?: string };
const key = "view:list";
export async function readListPreference(storage: Storage): Promise<ListPreference> {
  try {
    const saved = await storage.getJson<ListPreference>(key);
    if (typeof saved?.filter === "string") return saved;
  } catch { /* Missing or older storage */ }
  return { filter: "all" };
}

export async function saveListPreference(storage: Storage, preference: ListPreference) {
  try { await storage.setJson(key, preference); } catch { /* The current session still works. */ }
}
