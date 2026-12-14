import type { PluginPermission, StoredFile, WorkerToHostMessage } from "./schema";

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
type Contract = typeof rpcContract;
export type RpcResult<M extends RpcMethod> = Exclude<Contract[M]["result"], undefined>;
export type RpcParams<M extends RpcMethod> = {
  [K in keyof Contract[M]["fields"]]: Contract[M]["fields"][K] extends "string" ? string : boolean;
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
function validItem(v: unknown): boolean {
  return (
    object(v) &&
    text(v.id) &&
    text(v.title) &&
    strings(v, "subtitle", "meta") &&
    actions(v) &&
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
    case "text":
    case "textarea":
      return text(v.value) && strings(v, "placeholder");
    case "select":
      return text(v.value) && array(v.options, option);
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
function view(v: unknown): boolean {
  if (
    !object(v) ||
    !actions(v) ||
    !strings(v, "title", "subtitle") ||
    !optional(v.badge, (b) => object(b) && text(b.label))
  )
    return false;
  switch (v.kind) {
    case "list":
      return (
        strings(v, "searchValue", "searchPlaceholder") &&
        optional(
          v.header,
          (h) => object(h) && text(h.title) && strings(h, "subtitle", "secondaryTitle", "secondarySubtitle"),
        ) &&
        optional(
          v.emptyState,
          (e) => object(e) && text(e.title) && strings(e, "description") && optional(e.action, validAction),
        ) &&
        optional(
          v.filter,
          (f) =>
            object(f) &&
            option(f) &&
            text(f.id) &&
            array(f.groups, (g) => object(g) && strings(g, "title") && array(g.options, option)),
        ) &&
        array(
          v.sections,
          (s) =>
            object(s) && text(s.id) && text(s.title) && strings(s, "subtitle") && array(s.items, validItem),
        )
      );
    case "form":
      return (
        text(v.title) &&
        text(v.submitLabel) &&
        text(v.submitActionId) &&
        array(v.fields, field) &&
        optional(v.errors, (e) => object(e) && Object.values(e).every(text))
      );
    case "detail":
      return (
        text(v.title) &&
        strings(v, "body") &&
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

export function validMessage(v: unknown): v is WorkerToHostMessage {
  if (!object(v) || !optional(v.eventId, Number.isSafeInteger)) return false;
  switch (v.type) {
    case "ready":
      return (
        (v.protocolVersion === undefined || v.protocolVersion === 1) &&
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
