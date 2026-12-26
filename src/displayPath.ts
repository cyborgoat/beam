// Strip Windows extended-length prefixes for display only. File operations use the original path.
export function displayPath(path: string) {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
}

// The title already shows the leaf. Keep the parent visible, including drive roots.
export function displayParent(path: string) {
  const value = displayPath(path);
  const index = Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\"));
  if (index < 0) return value;
  return value.slice(0, index === 0 || (index === 2 && value[1] === ":") ? index + 1 : index);
}

export function folderName(path: string) {
  const clean = displayPath(path);
  if (clean === "/" || /^[A-Za-z]:[\\/]$/.test(clean)) return clean;
  return clean.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || clean;
}

// Compare whole components, so "Work" never matches a sibling named "Workshop".
function folderKey(path: string) {
  const clean = displayPath(path);
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(clean);
  return (windows ? clean.replaceAll("\\", "/").toLowerCase() : clean).replace(/\/+$/, "") + "/";
}

export function coveringFolder(roots: string[], path: string) {
  const key = folderKey(path);
  return roots.find(root => key.startsWith(folderKey(root)));
}

// A path can be both a watched file folder and an automatic app location.
export function searchFolderRows(roots: string[], applicationRoots: string[], customApplicationRoots: string[] = []) {
  const locations = new Map<string, { path: string; editable: boolean; applications: boolean; customPath?: string }>();
  for (const path of roots) {
    locations.set(folderKey(path), { path, editable: true, applications: false });
  }
  for (const path of applicationRoots) {
    const key = folderKey(path);
    const existing = locations.get(key);
    if (existing) existing.applications = true;
    else locations.set(key, { path, editable: false, applications: true });
  }
  for (const path of customApplicationRoots) {
    const key = folderKey(path);
    const existing = locations.get(key);
    if (existing) existing.customPath = path;
    else locations.set(key, { path, editable: false, applications: false, customPath: path });
  }
  return Array.from(locations.values());
}
