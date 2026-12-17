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
