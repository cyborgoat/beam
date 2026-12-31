import { aliasToken, hasParentCommand, subcommandPath } from "./alias-token.mjs";

const captureActions = ["display", "area", "gif-display", "gif-area"];
const slug = (value) => typeof value === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(value);
const label = (value, max) => typeof value === "string" && value.trim() && [...value].length <= max;
const permissions = new Set(["screen:capture", "search:live", "network", "calendar:read", "reminders", "storage", "workspace:read", "workspace:write", "clipboard", "open_url", "files:pick", "files:open"]);

// Both publishing paths consume the same package layout.
export function validateManifest(manifest, folder) {
  const check = (condition, field) => {
    if (!condition) throw new Error("Invalid " + field + " in " + folder + "/manifest.json");
  };
  check(manifest?.apiVersion === 1, "apiVersion");
  check(manifest.tools === undefined || typeof manifest.tools === "boolean", "tools");
  check(slug(manifest.id) && !["core"].includes(manifest.id), "id");
  if (manifest.previousId !== undefined) check(slug(manifest.previousId) &&
    !["core", "ai-chat", manifest.id].includes(manifest.previousId), "previousId");
  if (manifest.legacyIds !== undefined) {
    const ids = new Set(["core", "ai-chat", manifest.id, manifest.previousId]);
    check(Array.isArray(manifest.legacyIds) && (!manifest.legacyIds.length || manifest.previousId) &&
      manifest.legacyIds.every(id => slug(id) && !ids.has(id) && ids.add(id)), "legacyIds");
  }
  check(label(manifest.name, 64), "name");
  for (const key of ["icon", "description"]) {
    check(manifest[key] === undefined || typeof manifest[key] === "string", key);
  }
  check(label(manifest.version, 32) && /^[\w-][\w.+-]*$/.test(manifest.version), "version");
  check(manifest.iconFile === undefined || manifest.iconFile === "icon.webp", "iconFile");
  check(manifest.showcase === undefined || manifest.showcase === "showcase.json", "showcase");
  check(manifest.entry === "dist/index.js", "entry");
  const { commands, preferences = [], permissions: requested = [] } = manifest;
  check(Array.isArray(requested) && requested.every((p) => permissions.has(p)), "permissions");
  if (manifest.transfer !== undefined) {
    const x = manifest.transfer;
    check(x && manifest.tools && requested.includes("storage") && slug(x.format) &&
      ["source", "destination"].includes(x.direction) && label(x.description, 240) &&
      typeof x.key === "string" && /^[a-zA-Z0-9:_-]{1,128}$/.test(x.key) && Object.keys(x).length === 4, "transfer");
  }
  const scope = manifest.workspace;
  const extensions = scope?.extensions;
  const read = requested.includes("workspace:read");
  check(!requested.includes("workspace:write") || read, "workspace:write");
  check(read ? scope && Object.keys(scope).every(k => k === "extensions" || (k === "multiple" && typeof scope.multiple === "boolean") ||
    (k === "locationLabel" && scope.multiple === true && label(scope.locationLabel, 64))) && Array.isArray(extensions) &&
    extensions.length > 0 && extensions.length <= 64 && new Set(extensions).size === extensions.length &&
    extensions.every(e => typeof e === "string" && (/^[a-z0-9]{1,20}$/.test(e) || (e === "*" && extensions.length === 1)))
    : scope === undefined, "workspace.extensions");
  const { networkDomains = [], networkEndpointPreference, oauth } = manifest;
  const domain = d => typeof d === "string" && d.length <= 253 && d.includes(".") && !/^[\d.]+$/.test(d) &&
    d.split(".").every(part => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) &&
    URL.canParse("https://" + d) && new URL("https://" + d).hostname === d;
  check(Array.isArray(networkDomains) && networkDomains.length <= 16 &&
    new Set(networkDomains).size === networkDomains.length && networkDomains.every(domain) &&
    requested.includes("network") === (networkDomains.length > 0 || networkEndpointPreference !== undefined), "networkDomains");
  let defaultEndpoint;
  if (networkEndpointPreference !== undefined) {
    const field = Array.isArray(preferences) && preferences.find(f => f?.key === networkEndpointPreference);
    check(!oauth && field?.type === "text", "networkEndpointPreference");
    defaultEndpoint = field.default ?? "";
    if (defaultEndpoint !== "") {
      const raw = defaultEndpoint;
      check(typeof raw === "string" && raw.length <= 1024 && URL.canParse(raw), "networkEndpointPreference");
      const url = new URL(raw);
      const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
      check(raw === url.href && !url.username && !url.password && !/[?#]/.test(raw) &&
        (url.protocol === "https:" && domain(url.hostname) ||
          url.protocol === "http:" && local && Number(url.port) > 0), "networkEndpointPreference");
    }
  }
  const profiles = manifest.networkProfiles;
  if (profiles !== undefined) {
    check(networkEndpointPreference && profiles && typeof profiles === "object" && !Array.isArray(profiles) &&
      Object.keys(profiles).every(key => ["label", "apiKeyLabel", "summaryPreference", "endpointSuffix"].includes(key)) &&
      [profiles.label, profiles.apiKeyLabel].every(value => value === undefined ||
        (label(value, 48) && !/[\x00-\x1f\x7f]/.test(value))), "networkProfiles");
    const suffix = profiles.endpointSuffix;
    check(suffix === undefined || (typeof suffix === "string" && suffix.length <= 128 &&
      /^(\/[a-zA-Z0-9_-]+)+$/.test(suffix) &&
      (!defaultEndpoint || defaultEndpoint.endsWith(suffix))), "networkProfiles.endpointSuffix");
    const summary = profiles.summaryPreference;
    check(summary === undefined || (summary !== networkEndpointPreference &&
      preferences.some(field => field?.key === summary && field.type === "text")), "networkProfiles.summaryPreference");
  }
  if (oauth !== undefined) {
    const endpoint = raw => {
      if (typeof raw !== "string" || !URL.canParse(raw)) return false;
      const url = new URL(raw);
      return url.protocol === "https:" && networkDomains.includes(url.hostname) &&
        !url.port && !url.username && !url.password && !raw.includes("#") && !raw.includes("?");
    };
    check(networkDomains.includes(oauth?.domain) && endpoint(oauth.authorizeUrl) && endpoint(oauth.tokenUrl) &&
      label(oauth.clientId, Infinity) && Array.isArray(oauth.scopes) &&
      oauth.scopes.every(scope => typeof scope === "string" && /^\S+$/.test(scope)) &&
      Object.keys(oauth).every(k => ["domain", "authorizeUrl", "tokenUrl", "clientId", "scopes"].includes(k)), "oauth");
  }
  check(Array.isArray(commands) && commands.length && commands.length <= 32, "commands");
  const ids = new Set();
  const aliases = new Set();
  for (const { id, name, capture, panelId, acceptsArgument = true, alias = "", subtitle = "", label: action = "", keywords = [] } of commands) {
    check(typeof subtitle === "string" && typeof action === "string" &&
      Array.isArray(keywords) && keywords.every(word => typeof word === "string"), "command metadata");
    check(capture === undefined || requested.includes("screen:capture") && !acceptsArgument &&
      !panelId && ["bar", ...captureActions].includes(capture), "command capture");
    check(typeof acceptsArgument === "boolean", "command acceptsArgument");
    check(panelId === undefined || (manifest.presentation != null && slug(panelId)), "command panelId");
    check(slug(id) && !ids.has(id) && label(name, 80), "command");
    ids.add(id);
    if (alias === "") continue;
    check(
      aliasToken(alias) && !aliases.has(alias.toLowerCase()),
      "alias",
    );
    aliases.add(alias.toLowerCase());
  }
  const { primaryCommand, alternateNames = [] } = manifest;
  check(primaryCommand === undefined || ids.has(primaryCommand), "primaryCommand");
  const line = (s, max) => label(s, max) && !/[\x00-\x1f\x7f-\x9f]/.test(s);
  check(Array.isArray(alternateNames) && alternateNames.every(name => line(name, 64)) &&
    (!alternateNames.length || primaryCommand !== undefined || commands.length === 1), "alternateNames");
  if (manifest.widgets !== undefined) {
    const widgets = manifest.widgets;
    check(Array.isArray(widgets) && widgets.length <= 8 && (!widgets.length || requested.includes("storage")), "widgets");
    const seen = new Set();
    for (const widget of widgets) {
      check(slug(widget?.id) && !seen.has(widget.id) && line(widget.title, 48) && line(widget.description, 160) &&
        (widget.source === undefined ?
          typeof widget.storageKey === "string" && /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,127}$/.test(widget.storageKey) &&
          !widget.storageKey.startsWith("draft:") && widget.storageKey !== "workspace:index" :
          read && widget.storageKey === undefined && widget.source?.kind === "workspace" &&
          Object.keys(widget.source).length === 2 && Array.isArray(widget.source.flags) && widget.source.flags.length <= 16 &&
          widget.source.flags.every(slug) && new Set(widget.source.flags).size === widget.source.flags.length) &&
        Object.keys(widget).every(key => ["id", "title", "description", "storageKey","source"].includes(key)), "widget");
      seen.add(widget.id);
    }
  }
  if (manifest.settingsView !== undefined) {
    check(slug(manifest.settingsView) && !ids.has(manifest.settingsView) &&
      manifest.settingsView !== manifest.settingsAction?.commandId, "settingsView");
  }
  const action = manifest.settingsAction;
  if (action !== undefined) {
    check(slug(action?.commandId) && !ids.has(action.commandId) && line(action.label, 48) &&
      line(action.description, 160) && Object.keys(action).every(key =>
        ["commandId", "label", "description"].includes(key)), "settingsAction");
  }
  const p = manifest.presentation;
  if (p != null) {
    const w = p.window;
    check(p.mode === "detachable" && w?.layout === "tabs" &&
      Object.keys(p).every(k => ["mode", "window", "newTabCommand", "openTabCommand"].includes(k)) &&
      Object.keys(w).every(k => ["layout", "width", "height", "minWidth", "minHeight"].includes(k)) &&
      ids.has(p.newTabCommand) && ids.has(p.openTabCommand) &&
      [w.width, w.height, w.minWidth, w.minHeight].every(Number.isInteger) &&
      320 <= w.minWidth && w.minWidth <= w.width && w.width <= 4096 &&
      240 <= w.minHeight && w.minHeight <= w.height && w.height <= 4096, "presentation");
  }
  const paths = manifest.subcommandPaths;
  if (paths !== undefined) {
    check(manifest.aliasGroup && paths && typeof paths === "object" && !Array.isArray(paths) &&
      Object.keys(paths).length, "subcommandPaths");
  }
  if (manifest.aliasGroup !== undefined) {
    const group = manifest.aliasGroup;
    check(group && Object.keys(group).every(key => ["alias", "subcommands"].includes(key)), "aliasGroup");
    check(aliasToken(group.alias), "aliasGroup.alias");
    check(!aliases.size, "command alias alongside aliasGroup");
    const mapping = group.subcommands;
    check(mapping && typeof mapping === "object" && !Array.isArray(mapping) && Object.keys(mapping).length, "aliasGroup.subcommands");
    const used = new Set();
    for (const [id, tokens] of Object.entries(mapping)) {
      check(ids.has(id) && Array.isArray(tokens) && tokens.length, "aliasGroup.subcommands." + id);
      for (const token of tokens) {
        check(aliasToken(token) && !used.has(token.toLowerCase()), "aliasGroup.subcommands." + id);
        used.add(token.toLowerCase());
      }
    }
    for (const [id, names] of Object.entries(paths ?? {})) {
      check(ids.has(id) && Array.isArray(names) && names.length, "subcommandPaths." + id);
      for (const path of names) {
        check(subcommandPath(path) && path.includes(" ") && !used.has(path.toLowerCase()), "subcommandPaths." + id);
        used.add(path.toLowerCase());
      }
    }
    check(!hasParentCommand(used), "subcommandPaths parent conflict");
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
      check(commands.find(cmd => cmd.id === example.commandId).acceptsArgument !== false, "searchExample.argument");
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
    for (const bound of [field.min, field.max]) {
      check(bound == null || (Number.isInteger(bound) && bound >= 0 && bound <= 255), field.key);
    }
    if (field.type === "select" || field.options !== undefined) {
      check(
        Array.isArray(field.options) &&
          (field.type !== "select" || field.options.length) &&
          field.options.every((v) => typeof v === "string"),
        field.key,
      );
    }
  }
  const capture = manifest.captureSettings;
  if (capture !== undefined) {
    check(capture && commands.some(c => c.capture) &&
      Object.keys(capture).every(k => ["actions", "quality", "finish", "duration", "cursor"].includes(k)) &&
      Array.isArray(capture.actions) && capture.actions.length && new Set(capture.actions).size === capture.actions.length &&
      capture.actions.every(a => captureActions.includes(a)), "captureSettings");
    const find = key => preferences.find(f => f.key === key);
    for (const [key, choices] of [["quality", ["small", "balanced", "high"]], ["finish", ["preview", "copy", "save"]]]) {
      const mapping = capture[key];
      if (mapping === undefined) continue;
      const field = find(mapping?.preference);
      check(field?.type === "select" && Object.keys(mapping).every(k => ["preference","values"].includes(k)) &&
        mapping.values && typeof mapping.values === "object" && !Array.isArray(mapping.values) &&
        Object.keys(mapping.values).length === field.options.length &&
        field.options.every(v => Object.hasOwn(mapping.values, v) && choices.includes(mapping.values[v])), "captureSettings." + key);
    }
    if (capture.duration !== undefined) {
      const field = find(capture.duration);
      check(field?.type === "number" && field.min >= 5 && field.max <= 60 && field.min <= field.max, "captureSettings.duration");
    }
    if (capture.cursor !== undefined) check(find(capture.cursor)?.type === "toggle", "captureSettings.cursor");
  }
  const reg = manifest.registeredCommands;
  if (reg !== undefined) {
    const reserved = new Set([...ids, manifest.settingsView, action?.commandId]);
    check(requested.includes("storage") && slug(reg?.commandId) && !reserved.has(reg.commandId), "registeredCommands");
    reserved.add(reg.commandId);
    const switches = ["matchNames", "matchKeywords", "fuzzy", "showSubtitle", "showIcons", "prompt", "inlineArguments"];
    for (const [key, value] of Object.entries(reg)) {
      if (key === "commandId" || key === "initial") continue;
      check(switches.includes(key) && preferences.some(f => f.key === value && f.type === "toggle"), "registeredCommands." + key);
    }
    const { initial = [] } = reg;
    check(Array.isArray(initial) && initial.length <= 32, "registeredCommands.initial");
    if (manifest.aliasGroup) aliases.add(manifest.aliasGroup.alias.toLowerCase());
    const bytes = (s, max) => typeof s === "string" && new TextEncoder().encode(s).length <= max;
    for (const item of initial) {
      check(typeof item?.id === "string" && /^[a-z0-9_-]{1,40}$/.test(item.id) && !reserved.has(item.id) &&
        label(item.name, 100) && typeof item.enabled === "boolean" && item.version === 0 &&
        bytes(item.data, 65536) && slug(item.icon) &&
        (item.subtitle === undefined || bytes(item.subtitle, 2048)) &&
        (item.acceptsArgument === undefined || typeof item.acceptsArgument === "boolean") &&
        (item.argumentPrompt == null || label(item.argumentPrompt, 80)) &&
        (item.keywords === undefined || Array.isArray(item.keywords) && item.keywords.length <= 32 &&
          item.keywords.every(word => bytes(word, 256) && word.length)) &&
        (item.alias === "" || aliasToken(item.alias) && !aliases.has(item.alias.toLowerCase())) &&
        Object.keys(item).every(key => ["id", "name", "enabled", "alias", "version", "data", "icon",
          "keywords", "subtitle", "acceptsArgument", "argumentPrompt"].includes(key)), "registeredCommands.initial");
      reserved.add(item.id);
      if (item.alias) aliases.add(item.alias.toLowerCase());
    }
  }
  return manifest;
}

// The website and standalone packagers use this same allowlist.
export function packageFiles(manifest, showcase) {
  const files = ["manifest.json", manifest.entry];
  if (manifest.iconFile === "icon.webp") files.push(manifest.iconFile);
  if (manifest.showcase) {
    if (!showcase || typeof showcase !== "object" || Array.isArray(showcase) ||
        (showcase.about !== undefined && typeof showcase.about !== "string")) {
      throw new Error("Invalid showcase in " + manifest.id);
    }
    for (const key of ["examples", "previews"]) {
      const items = showcase[key];
      if (items !== undefined && (!Array.isArray(items) || items.length > 8)) {
        throw new Error("Expected up to eight " + key + " in " + manifest.id);
      }
    }
    for (const example of showcase.examples ?? []) {
      const preview = example?.preview;
      if (!label(example?.input, Infinity) || !label(example.description, Infinity) ||
          (preview != null && (!["value", "task", "excerpt"].includes(preview.kind) || !label(preview.text, 160)))) {
        throw new Error("Invalid showcase example in " + manifest.id);
      }
    }
    files.push(manifest.showcase);
    for (const { file, label, alt } of showcase.previews ?? []) {
      if (typeof file !== "string" || !/^[\w-]+\.webp$/.test(file) ||
          typeof label !== "string" || !label.trim() || typeof alt !== "string" || !alt.trim() ||
          files.includes("previews/" + file)) {
        throw new Error("Invalid preview in " + manifest.id);
      }
      files.push("previews/" + file);
    }
  }
  return files;
}
