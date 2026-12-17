const slug = (value) => typeof value === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(value);
const label = (value, max) => typeof value === "string" && value.trim() && [...value].length <= max;
const permissions = new Set(["storage", "notes:folder", "clipboard", "open_url", "files:pick", "files:open"]);

// Both publishing paths consume the same in-repository package layout.
export function validateManifest(manifest, folder) {
  const check = (condition, field) => {
    if (!condition) throw new Error("Invalid " + field + " in " + folder + "/manifest.json");
  };
  check(manifest?.apiVersion === 1, "apiVersion");
  check(slug(manifest.id) && !["core", "calculator", "quicklinks"].includes(manifest.id), "id");
  check(label(manifest.name, 64), "name");
  check(label(manifest.version, 32) && /^[\w-][\w.+-]*$/.test(manifest.version), "version");
  check(manifest.showcase === undefined || manifest.showcase === "showcase.json", "showcase");
  check(manifest.entry === "dist/index.js", "entry");
  const { commands, preferences = [], permissions: requested = [] } = manifest;
  check(Array.isArray(requested) && requested.every((p) => permissions.has(p)), "permissions");
  check(Array.isArray(commands) && commands.length && commands.length <= 32, "commands");
  const ids = new Set();
  const aliases = new Set();
  for (const { id, name, alias = "" } of commands) {
    check(slug(id) && !ids.has(id) && label(name, 80), "command");
    ids.add(id);
    if (alias === "") continue;
    check(
      typeof alias === "string" &&
        /^[a-z][a-z0-9_-]{0,31}$/i.test(alias) &&
        !aliases.has(alias.toLowerCase()),
      "alias",
    );
    aliases.add(alias.toLowerCase());
  }
  if (manifest.searchProvider !== undefined) {
    const provider = manifest.searchProvider;
    check(provider?.source === "markdown" && requested.includes("notes:folder"), "searchProvider.source");
    check(provider.showMetadata === undefined || typeof provider.showMetadata === "boolean", "searchProvider.showMetadata");
    check(ids.has(provider.commandId), "searchProvider.commandId");
    check(label(provider.itemLabel, 32) && label(provider.actionLabel, 64), "searchProvider labels");
  }
  if (manifest.searchExample !== undefined) {
    const example = manifest.searchExample;
    check(ids.has(example?.commandId), "searchExample.commandId");
    check(label(example.description, 240), "searchExample.description");
    if (example.preview !== undefined) {
      check(["value", "task", "excerpt"].includes(example.preview?.kind) &&
        label(example.preview.text, 160), "searchExample.preview");
    }
    // Reserve room for a 32-character alias and one space in the 256-unit launcher input.
    if (example.argument !== undefined) {
      check(label(example.argument, 223) && example.argument.length <= 223 &&
        !/[\r\n]/.test(example.argument), "searchExample.argument");
    }
  }
  const keys = new Set();
  check(Array.isArray(preferences), "preferences");
  for (const field of preferences) {
    check(
      slug(field.key) &&
        !keys.has(field.key) &&
        typeof field.group === "string" &&
        typeof field.label === "string",
      "preference",
    );
    keys.add(field.key);
    check(
      ["text", "number", "toggle", "select"].includes(field.type) &&
        (field.default === undefined || typeof field.default === "string"),
      field.key,
    );
    if (field.type === "select") {
      check(
        Array.isArray(field.options) &&
          field.options.length &&
          field.options.every((v) => typeof v === "string"),
        field.key,
      );
    }
  }
  return manifest;
}

// Keep local staging and both archive writers on the same package allowlist.
export function packageFiles(manifest, showcase) {
  const files = ["manifest.json", manifest.entry];
  if (manifest.showcase) {
    files.push(manifest.showcase);
    for (const { file, label, alt } of showcase.previews ?? []) {
      if (!/^[\w-]+\.webp$/.test(file) || !label?.trim() || !alt?.trim()) {
        throw new Error("Invalid preview in " + manifest.id);
      }
      files.push("previews/" + file);
    }
  }
  return files;
}
