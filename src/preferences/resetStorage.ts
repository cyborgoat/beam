// Only Beam-owned UI state is kept in web storage. Plugin records live in SQLite.
export function resetStorage(storage: Storage) {
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key?.startsWith("beam.") || key?.startsWith("mention:")) storage.removeItem(key);
  }
}
