export const aliasToken = value => typeof value === "string" && /^[a-z][a-z0-9_-]{0,31}$/i.test(value);

// Leave room for a 32-character prefix and a space in Beam's search field.
export const subcommandPath = value => typeof value === "string" && value.length <= 223 &&
  value.split(" ").every(aliasToken);

export function hasParentCommand(paths) {
  for (const path of paths) {
    for (let i = path.indexOf(" "); i >= 0; i = path.indexOf(" ", i + 1)) {
      if (paths.has(path.slice(0, i))) return true;
    }
  }
  return false;
}
