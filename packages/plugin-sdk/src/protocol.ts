import type { PluginPermission, StoredFile, WorkerToHostMessage } from "./schema.js";

type Fields = Record<string, "string" | "boolean" | "optionalBoolean">;
function method<Result>() {
  return <F extends Fields>(fields: F, ...permissions: PluginPermission[]) => ({
    fields,
    permissions,
    result: undefined as Result | undefined,
  });
}
const action = method<void>();
export const rpcContract = {
  "notes.request": method<string>()({ request: "string" }, "notes:folder"),
  "notes.choose": method<boolean>()({}, "notes:folder"),
  "storage.get": method<string | null>()({ key: "string" }, "storage"),
  "storage.set": action({ key: "string", value: "string" }, "storage"),
  "storage.remove": action({ key: "string" }, "storage"),
  "storage.list": method<string[]>()({}, "storage"),
  "files.pick": method<StoredFile[]>()({ multiple: "optionalBoolean" }, "files:pick"),
  "files.open": action({ fileId: "string" }, "files:open"),
  "files.reveal": action({ fileId: "string" }, "files:open"),
  "files.delete": action({ fileId: "string" }, "files:pick", "storage"),
  "clipboard.copy": action({ text: "string", hide: "optionalBoolean" }, "clipboard"),
  "url.open": action({ url: "string" }, "open_url"),
  "toast.show": action({ message: "string" }),
  "nav.pop": action({}),
  "nav.close": action({}),
};

export type RpcMethod = keyof typeof rpcContract;
export function rpcTimeoutMs(method?: RpcMethod): number {
  return method === "files.pick" || method === "notes.choose" ? 300_000 : 30_000;
}

type Contract = typeof rpcContract;
export type RpcResult<M extends RpcMethod> = Exclude<Contract[M]["result"], undefined>;
export type RpcParams<M extends RpcMethod> = {
  [K in keyof Contract[M]["fields"] as Contract[M]["fields"][K] extends "optionalBoolean" ? never : K]:
    Contract[M]["fields"][K] extends "string" ? string : boolean;
} & {
  [K in keyof Contract[M]["fields"] as Contract[M]["fields"][K] extends "optionalBoolean" ? K : never]?: boolean;
};

type RecordValue = Record<string, unknown>;
function object(value: unknown): value is RecordValue {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
const text = (v: unknown) => typeof v === "string";
const optional = (v: unknown, valid: (item: unknown) => boolean) => v === undefined || valid(v);
const array = (v: unknown, valid: (item: unknown) => boolean) => Array.isArray(v) && v.every(valid);
const strings = (v: RecordValue, ...keys: string[]) => keys.every((key) => optional(v[key], text));
function validAction(v: unknown): boolean {
  return (
    object(v) &&
    text(v.id) &&
    text(v.label) &&
    strings(v, "icon", "keybinding", "style") &&
    optional(v.shortcut, (keys) => array(keys, text)) &&
    optional(v.confirmation, (c) => object(c) && text(c.title) && text(c.description) && text(c.confirmLabel))
  );
}
function actions(v: RecordValue) {
  return (
    optional(v.primaryAction, validAction) &&
    optional(v.openAction, validAction) &&
    optional(v.actions, (items) => array(items, validAction))
  );
}
function validFilter(f: unknown): boolean {
  return object(f) && option(f) && text(f.id) && strings(f, "icon", "placeholder") &&
    optional(f.searchable, s => typeof s === "boolean") &&
    array(f.groups, g => object(g) && strings(g, "title") && array(g.options, option));
}

function validItem(v: unknown): boolean {
  return (
    object(v) &&
    text(v.id) &&
    text(v.title) &&
    strings(v, "subtitle", "meta") &&
    actions(v) &&
    optional(v.trailingAction, validAction) &&
    optional(v.leading, (l) => object(l) && strings(l, "actionId", "icon", "label")) &&
    optional(v.accessories, (items) =>
      array(items, (a) => object(a) && strings(a, "text", "icon", "tooltip")),
    )
  );
}
const option = (v: unknown) => object(v) && text(v.value) && text(v.label);
function field(v: unknown): boolean {
  if (!object(v) || !text(v.id) || !text(v.label)) return false;
  switch (v.kind) {
    case "color":
      return text(v.value) && /^#[a-f0-9]{6}$/i.test(v.value);
    case "tags":
    case "text":
      return text(v.value) && strings(v, "placeholder") &&
        optional(v.autoFocus, b => typeof b === "boolean") &&
        optional(v.suggestions, items => array(items, text));
    case "textarea":
      return text(v.value) && strings(v, "placeholder");
    case "select":
      return (
        text(v.value) &&
        optional(v.autoFocus, b => typeof b === "boolean") &&
        optional(v.style, (s) => s === "icons" || s === "dropdown" || s === "segmented") &&
        array(v.options, (item) => object(item) && option(item) && strings(item, "icon", "color"))
      );
    case "date":
      return text(v.value) && optional(v.presets, (p) => array(p, option));
    case "files":
    case "urls":
      return (
        text(v.addActionId) &&
        text(v.removeActionId) &&
        array(
          v[v.kind],
          (item) =>
            object(item) &&
            text(item.id) &&
            (v.kind === "files"
              ? text(item.name) && Number.isFinite(item.sizeBytes)
              : text(item.label) && text(item.url)),
        )
      );
    default:
      return false;
  }
}
const validHeight = (h: unknown) => typeof h === "number" && Number.isFinite(h) && h > 0;
const validLayout = (layout: unknown) => layout === "document" || layout === "composer";

function view(v: unknown): boolean {
  if (
    !object(v) ||
    !actions(v) ||
    !optional(v.preferredHeight, validHeight) ||
    !strings(v, "title", "subtitle") ||
    !optional(v.badge, (b) => object(b) && text(b.label) && strings(b, "icon"))
  )
    return false;
  switch (v.kind) {
    case "list":
      return (
        optional(v.trackSelection, b => typeof b === "boolean") &&
        optional(v.split, b => typeof b === "boolean") &&
        optional(v.preview, p => object(p) && text(p.itemId) && object(p.detail) && p.detail.kind === "detail" && view(p.detail)) &&
        strings(v, "searchValue", "searchPlaceholder") &&
        optional(
          v.header,
          (h) => object(h) && text(h.title) && strings(h, "subtitle", "secondaryTitle", "secondarySubtitle"),
        ) &&
        optional(
          v.emptyState,
          (e) => object(e) && text(e.title) && strings(e, "description") && optional(e.action, validAction),
        ) &&
        optional(v.filter, validFilter) &&
        optional(v.controls, controls => array(controls, c => object(c) && (
          (c.kind === "filter" && validFilter(c.filter)) ||
          (c.kind === "action" && validAction(c.action) && optional(c.disabled, d => typeof d === "boolean"))
        ))) &&
        array(
          v.sections,
          (s) =>
            object(s) && text(s.id) && text(s.title) && strings(s, "subtitle") && array(s.items, validItem),
        )
      );
    case "form":
      return (
        text(v.title) &&
        optional(v.dirty, b => typeof b === "boolean") &&
        optional(v.editor, b => typeof b === "boolean") &&
        optional(v.layout, validLayout) &&
        strings(v, "notice") && optional(v.toolbar, a => array(a, validAction)) &&
        optional(v.outputs, rows => array(rows, r => object(r) && option(r) &&
          optional(r.action, validAction) && optional(r.highlighted, h => typeof h === "boolean"))) &&
        text(v.submitLabel) &&
        text(v.submitActionId) &&
        array(v.fields, field) &&
        optional(v.errors, (e) => object(e) && Object.values(e).every(text))
      );
    case "detail":
      return (
        text(v.title) &&
        strings(v, "body", "language") &&
        optional(v.bodyFormat, (f) => f === "markdown" || f === "code" || f === "text") &&
        optional(v.lineNumbers, (n) => typeof n === "boolean") &&
        optional(
          v.status,
          (s) =>
            object(s) &&
            text(s.message) &&
            (s.kind === "loading" || s.kind === "empty" || s.kind === "error"),
        ) &&
        optional(v.metadataStyle, style => style === "inline") &&
        array(v.metadata, option) &&
        optional(v.attachments, (a) =>
          array(
            a,
            (item) =>
              object(item) &&
              text(item.id) &&
              text(item.name) &&
              text(item.openActionId) &&
              strings(item, "meta"),
          ),
        )
      );
    default:
      return false;
  }
}

export function viewError(v: unknown) {
  if (!object(v)) return "Expected a plugin view.";
  if (!optional(v.preferredHeight, validHeight)) return "Expected a positive, finite preferredHeight.";
  if (v.kind === "form" && !optional(v.layout, validLayout)) return "Expected document or composer as the form layout.";
  if (v.kind === "form" && Array.isArray(v.fields)) {
    const index = v.fields.findIndex((item) => !field(item));
    if (index >= 0) return "Invalid form.fields[" + index + "]. Check the field kind, value and options.";
  }
  if (v.kind === "detail")
    return "Invalid detail view. Check bodyFormat, language, status, metadata and attachments.";
  return "Invalid plugin view. Expected a list, form or detail with valid actions.";
}

export function validMessage(v: unknown): v is WorkerToHostMessage {
  if (
    !object(v) ||
    !optional(v.eventId, (id) => typeof id === "number" && Number.isSafeInteger(id) && id >= 0)
  )
    return false;
  switch (v.type) {
    case "ready":
      return (
        (v.protocolVersion === undefined || v.protocolVersion === 1) &&
        optional(v.acknowledgesEvents, (a) => typeof a === "boolean") &&
        optional(v.capabilities, (c) => array(c, text))
      );
    case "error":
      return text(v.message);
    case "render":
      return view(v.view);
    case "rpc":
      return (
        Number.isSafeInteger(v.id) && typeof v.method === "string" && Object.hasOwn(rpcContract, v.method)
      );
    default:
      return false;
  }
}

export function validateRpc(method: RpcMethod, params: unknown, permissions: Set<PluginPermission>) {
  const spec = rpcContract[method];
  if (spec.permissions.length && !spec.permissions.some((p) => permissions.has(p))) {
    throw new Error("Missing permission for " + method);
  }
  const args = params ?? {};
  if (!object(args)) throw new Error("Expected RPC parameters.");
  for (const [key, type] of Object.entries(spec.fields)) {
    if (
      type === "optionalBoolean"
        ? args[key] !== undefined && typeof args[key] !== "boolean"
        : typeof args[key] !== type
    ) {
      throw new Error("Invalid " + key + " for " + method);
    }
  }
  return args;
}
