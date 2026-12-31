import type { ChecklistItem, PluginPermission, StoredFile, WorkerToHostMessage } from "./schema.js";
import type { ToolReview } from "./review.js";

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
  "http.request": method<{ status: number; body: string }>()({ requestId: "string", request: "string" }, "network"),
  "http.cancel": action({ requestId: "string" }, "network"),
  "calendar.read": method<string>()({ fileId: "string" }, "calendar:read"),
  "workspace.request": method<string>()({ request: "string" }, "workspace:read"),
  "workspace.folder": method<string>()({ request: "string" }, "workspace:write"),
  "workspace.manage": method<string | null>()({ action: "string" }, "workspace:read"),
  "workspace.choose": method<boolean>()({}, "workspace:read"),
  "search.items": method<import("./search.js").SearchItem[]>()({ change: "string" }, "storage"),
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
  "tabs.open": action({ documentId: "string" }),
  "tabs.create": action({argument:"string"}),
  "tabs.close": action({}),
  "nav.pop": action({}),
  "nav.close": action({}),
};

export type RpcMethod = keyof typeof rpcContract;
export function rpcTimeoutMs(method?: RpcMethod): number {
  if (method === "http.request") return 100_000;
  return method === "files.pick" || method === "workspace.choose" || method === "workspace.manage" || method === "workspace.folder" ? 300_000 : 30_000;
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
const semanticColor = (color: unknown) =>
  typeof color === "string" && ["default", "muted", "blue", "purple", "green", "amber", "red"].includes(color);
const strings = (v: RecordValue, ...keys: string[]) => keys.every((key) => optional(v[key], text));

const relative = (path: string) => path.split(/[\\/]/).every(segment =>
  !!segment && segment !== "." && segment !== ".." && !/[:\x00-\x1f]/.test(segment));
function imageLocation(v: unknown) {
  return object(v) && typeof v.workspace === "string" && !!v.workspace && v.workspace.length <= 256 &&
    typeof v.folder === "string" && (!v.folder || relative(v.folder)) &&
    optional(v.assetFolder, path => typeof path === "string" && path.length <= 512 &&
      !path.includes("\\") && path.split("/").length <= 16 && relative(path));
}

/** Tool replies come from isolated workers, including older and third-party SDKs. */
export function validToolReview(v: unknown): v is ToolReview {
  const label = (s: unknown) => typeof s === "string" && !!s.trim();
  const labels = (a: unknown) => array(a, label);
  return object(v) && label(v.title) && label(v.action) &&
    optional(v.summary, labels) && optional(v.warnings, labels) && optional(v.sections, sections =>
      array(sections, section => {
        if (!object(section) || !strings(section, "title")) return false;
        switch (section.kind) {
          case "fields": return array(section.fields, field => object(field) && label(field.label) &&
            text(field.value) && strings(field, "previous") && optional(field.color, semanticColor));
          case "text": return text(section.value) && strings(section, "previous");
          case "tags": return labels(section.values) && optional(section.previous, labels);
          case "list": return array(section.items, item => object(item) && label(item.label) &&
            optional(item.checked, checked => typeof checked === "boolean"));
          default: return false;
        }
      }));
}

function confirmation(c: unknown): c is RecordValue {
  return object(c) && text(c.title) && text(c.description) && text(c.confirmLabel);
}
function validAction(v: unknown): boolean {
  return (
    object(v) &&
    text(v.id) &&
    text(v.label) &&
    strings(v, "icon", "keybinding", "style") &&
    optional(v.shortcut, (keys) => array(keys, text)) &&
    optional(v.confirmation, confirmation)
  );
}
function disclosure(v: unknown) {
  return object(v) && typeof v.expanded === "boolean" && text(v.toggleActionId) &&
    optional(v.action, a => object(a) && validAction(a) && (a.style !== "destructive" || !!a.confirmation));
}
function batchActions(value: unknown) {
  return array(value, a => object(a) && validAction(a) && optional(a.completed, b => typeof b === "boolean")
    && (a.style !== "destructive" || !!a.confirmation));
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

function savedItem(v: unknown) {
  return object(v) && text(v.id) && text(v.title) && optional(v.kind, kind => kind === "folder");
}

function validItem(v: unknown): boolean {
  return (
    object(v) &&
    text(v.id) &&
    text(v.title) &&
    strings(v, "subtitle", "meta", "batchNote") &&
    actions(v) &&
    optional(v.trailingAction, a => object(a) && validAction(a) && optional(a.showOnHover, b => typeof b === "boolean")) &&
    optional(v.leading, (l) => object(l) && strings(l, "actionId", "icon", "label")) &&
    optional(v.accessories, (items) =>
      array(items, (a) => object(a) && strings(a, "text", "icon", "tooltip")),
    )
  );
}
const option = (v: unknown) => object(v) && text(v.value) && text(v.label);
export function parseChecklist(value: string): ChecklistItem[] {
  const rows: unknown = JSON.parse(value);
  if (!Array.isArray(rows) || rows.length > 100 ||
      !rows.every(row => typeof row?.id === "string" && row.id && row.id.length <= 128 &&
        typeof row.title === "string" && row.title.length <= 200 && typeof row.completed === "boolean") ||
      new Set(rows.map(row => row.id)).size !== rows.length) throw Error("Invalid checklist");
  return rows;
}

function generator(v: unknown) {
  return object(v) && typeof v.length === "number" && Number.isInteger(v.length) && v.length >= 8 && v.length <= 128 &&
    typeof v.excludeSimilar === "boolean" && Array.isArray(v.groups) && v.groups.length > 0 &&
    new Set(v.groups).size === v.groups.length && v.groups.every(g=>["Uppercase","Lowercase","Numbers","Symbols"].includes(g));
}

function sidebar(v: unknown): boolean {
  const ids = new Set<string>();
  let count = 0;
  const label = (s: unknown) => text(s) && !!s.trim() && s.length <= 1024;
  const actions = (a: unknown) => Array.isArray(a) && a.length <= 32 && new Set(a.map(x=>x?.id)).size===a.length && a.every(x =>
    object(x) && label(x.id) && label(x.label) && optional(x.icon,label) && optional(x.prompt,label) &&
    optional(x.style,s=>s==="destructive") && optional(x.promptValue,s=>!!x.prompt && text(s)) &&
    optional(x.rename,r=>(r==="file" || r==="folder") && !!x.prompt && label(x.promptValue)) &&
    optional(x.workspaceRevision,r=>x.rename==="file" && label(r)) &&
    optional(x.chooseTarget,b=>typeof b === "boolean") && !(x.prompt && x.chooseTarget) &&
    optional(x.confirmation,c=>!x.prompt && !x.chooseTarget && confirmation(c) && optional(c.value,text)));
  function item(i:unknown,depth:number):boolean {
    if (!object(i) || !text(i.id) || !label(i.id) || ids.has(i.id) || depth>64 || ++count>20000) return false;
    ids.add(i.id);
    return label(i.title) && optional(i.icon,label) && optional(i.badge,label) && optional(i.documentId,label) &&
      optional(i.previewTab,b=>typeof b==="boolean" && (!b || (label(i.documentId) && i.children===undefined))) &&
      optional(i.draggable,b=>typeof b==="boolean") && optional(i.dropTarget,b=>typeof b==="boolean") &&
      optional(i.workspaceFolder,f=>Array.isArray(i.children) && text(f) && relative(f)) &&
      optional(i.actions,actions) && optional(i.children,a=>depth>0 && array(a,c=>item(c,depth+1)));
  }
  return object(v) && label(v.id) && label(v.title) && optional(v.selected,label) && optional(v.rootLabel,label) && optional(v.search,text) &&
    optional(v.remappedIds, r => object(r) && !Array.isArray(r) && Object.keys(r).length <= 20000 &&
      Object.entries(r).every(([key,value]) => label(key) && (value === null || label(value)))) &&
    optional(v.actions,actions) && optional(v.titleActionId, id => label(id) && Array.isArray(v.actions) && v.actions.some(a => a.id === id)) &&
    Array.isArray(v.sections) && v.sections.length<=128 && new Set(v.sections.map(s=>s?.id)).size===v.sections.length && v.sections.every(s =>
      object(s) && label(s.id) && optional(s.title,label) && (s.kind==="tree" || s.kind==="list") &&
      array(s.items,i=>item(i,s.kind==="tree"?1:0))) &&
    optional(v.workspaceFiles, f => object(f) && label(f.workspace) && label(f.sectionId) &&
      optional(f.acceptDrops, flag => typeof flag === "boolean") &&
      optional(f.trashAttachments, flag => typeof flag === "boolean") &&
      optional(f.renameAttachments, flag => typeof flag === "boolean") &&
      optional(f.moveFolders, flag => typeof flag === "boolean") &&
      optional(f.copyRelativePath, flag => typeof flag === "boolean") &&
      optional(f.imageTabArgument, label) &&
      Array.isArray(v.sections) && v.sections.some(s => s.kind === "tree" && s.id === f.sectionId));
}

function field(v: unknown): boolean {
  if (!object(v) || !text(v.id) || !text(v.label)) return false;
  switch (v.kind) {
    case "checklist":
      if (typeof v.value !== "string" || !strings(v, "placeholder")) return false;
      try { parseChecklist(v.value); return true; } catch { return false; }
    case "checkbox":
      return v.value === "true" || v.value === "false";
    case "slider":
      return typeof v.value === "string" && v.value.trim() !== "" && Number.isFinite(Number(v.value)) &&
        typeof v.min === "number" && typeof v.max === "number" && Number.isFinite(v.min) &&
        Number.isFinite(v.max) && v.min < v.max && Number(v.value) >= v.min && Number(v.value) <= v.max &&
        optional(v.step, n => typeof n === "number" && Number.isFinite(n) && n > 0);
    case "color":
      return text(v.value) && /^#[a-f0-9]{6}$/i.test(v.value);
    case "tags":
    case "text":
      if (v.generator !== undefined && (v.masked !== true || (typeof v.generator !== "boolean" && !generator(v.generator)))) return false;
      if (v.pickColor !== undefined && (v.kind !== "text" || v.masked || !object(v.pickColor) ||
          !validAction(v.pickColor) || !strings(v.pickColor, "launchCommand"))) return false;
      if (v.insertText !== undefined && (v.kind !== "text" || v.masked || !object(v.insertText) ||
          !text(v.insertText.label) || !text(v.insertText.value) || !v.insertText.label || !v.insertText.value ||
          /[\r\n]/.test(String(v.insertText.value)))) return false;
      if (v.masked !== undefined && (v.kind !== "text" || typeof v.masked !== "boolean" ||
          (v.masked && v.suggestions !== undefined))) return false;
      return text(v.value) && strings(v, "placeholder") &&
        optional(v.autoFocus, b => typeof b === "boolean") &&
        optional(v.suggestions, items => array(items, text));
    case "textarea":
      return text(v.value) && strings(v, "placeholder") && optional(v.collapsed, b => typeof b === "boolean");
    case "select":
      return (
        text(v.value) &&
        optional(v.autoFocus, b => typeof b === "boolean") &&
        optional(v.allowUpload, b => typeof b === "boolean" && v.style === "icons") &&
        optional(v.style, (s) => s === "icons" || s === "dropdown" || s === "segmented" || s === "combobox" || s === "radio") &&
        array(v.options, (item) => object(item) && option(item) && strings(item, "icon", "color"))
      );
    case "time":
    case "datetime":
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

const range = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const date = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const rich = (v: unknown) => object(v) && strings(v, "body", "language") &&
  optional(v.bodyFormat, f => f === "markdown" || f === "code" || f === "text") &&
  optional(v.lineNumbers, b => typeof b === "boolean");
const attachment = (v: unknown) => object(v) && text(v.id) && text(v.name) &&
  text(v.openActionId) && strings(v, "meta", "removeActionId", "revealActionId");
const activity = (v: unknown) => object(v) && (v.kind === "thinking"
  ? text(v.text) && typeof v.active === "boolean"
  : v.kind === "tool" && text(v.name) && text(v.input) && strings(v, "output") &&
    (v.state === "pending" || v.state === "unavailable" || v.state === "success" || v.state === "error"));
const tool = (v: unknown) => object(v) && (v.kind === "action"
  ? validAction(v.action) && optional(v.disabled, b => typeof b === "boolean")
  : ((v.kind === "combobox" && optional(v.style, s => s === "sort")) || v.kind === "tabs" || v.kind === "segmented") &&
    text(v.id) && option(v) && array(v.options, option));

function chatSessions(value: unknown): boolean {
  if (!object(value) || !text(value.activeId) || !Array.isArray(value.items) ||
      !optional(value.rename, validAction) ||
      ![value.select, value.close, value.archive, value.restore, value.delete].every(validAction)) return false;
  const ids = new Set<string>();
  let active = false;
  for (const item of value.items) {
    if (!object(item) || typeof item.id !== "string" || !item.id || ids.has(item.id) ||
        !text(item.title) || !range(item.updatedAt, 0, 8.64e15) ||
        !optional(item.lastActiveAt, n => range(n, 0, 8.64e15)) ||
        !optional(item.webSearch, b => typeof b === "boolean") ||
        !optional(item.pinned, b => typeof b === "boolean") ||
        !optional(item.busy, b => typeof b === "boolean") ||
        (item.state !== "open" && item.state !== "closed" && item.state !== "archived")) return false;
    ids.add(item.id);
    if (item.id === value.activeId && item.state === "open") active = true;
  }
  return active;
}

function formComposition(value: unknown, fields: unknown): boolean {
  if (!object(value) || !text(value.icon) || !Array.isArray(fields)) return false;
  if (value.kind === "centered") return true;
  if (value.kind !== "grouped" || !Array.isArray(value.groups)) return false;
  const remaining = new Map(fields.map(f => [f.id, f]));
  if (remaining.size !== fields.length || remaining.get(value.titleField)?.kind !== "text") return false;
  remaining.delete(value.titleField);
  if (value.toggle !== undefined) {
    const toggle = value.toggle;
    if (!object(toggle) || !text(toggle.icon) || remaining.get(toggle.field)?.kind !== "checkbox") return false;
    remaining.delete(toggle.field);
  }
  return value.groups.every(group => Array.isArray(group) && group.length > 0 &&
    group.every(row => Array.isArray(row) && row.length >= 1 && row.length <= 2 &&
      row.every(id => remaining.delete(id)))) && !remaining.size;
}

function still(value: unknown, limit: number) {
  return typeof value === "string" && value.length <= limit &&
    /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function chatImage(value: unknown, full = false) {
  return object(value) && text(value.name) && range(value.width, 1, 2048) && range(value.height, 1, 2048) &&
    still(value.thumbnail, 128 * 1024) && (!full || still(value.dataUrl, 448 * 1024));
}

function chatTextFile(value: unknown) {
  return object(value) && !("dataUrl" in value) && text(value.name) &&
    typeof value.text === "string" && Number.isSafeInteger(value.sizeBytes);
}

function view(v: unknown): boolean {
  if (
    !object(v) ||
    !actions(v) ||
    !optional(v.sidebar, sidebar) ||
    !optional(v.recovery, r => !v.sensitiveSession && object(r) && typeof r.key === "string" &&
      /^draft:[a-zA-Z0-9._:-]{1,122}$/.test(r.key) && typeof r.value === "string" &&
      (!Array.isArray(v.fields) || !v.fields.some(f => f?.masked))) ||
    !optional(v.canGoBack, flag => typeof flag === "boolean") ||
    !optional(v.sensitiveSession, s => typeof s === "boolean") ||
    !optional(v.privateSession, mode => v.sensitiveSession === true && v.tab === undefined &&
      (mode === "locked" || mode === "open" || (mode === "draft" && v.kind === "form" && object(v.composition) && v.composition.kind === "grouped"))) ||
    !optional(v.preferredHeight, validHeight) ||
    !optional(v.tab, t => object(t) && typeof t.title === "string" && typeof t.dirty === "boolean" &&
      optional(t.openInWindow, flag => typeof flag === "boolean" && (!flag || v.kind === "detail" ||
        (v.kind === "form" && v.editor === true))) &&
      optional(t.panel, flag => typeof flag === "boolean" && (!flag || (v.kind === "chat" && !!t.documentId))) &&
      optional(t.workspace, key => !t.panel && typeof key === "string" && !!key && key.length <= 256) &&
      optional(t.resumeArgument, arg => !!t.workspace && !t.panel && text(arg) && arg.length <= 512) &&
      optional(t.newTabArgument, arg => !t.panel && text(arg)) &&
      optional(t.sidebarDraft, d => !t.panel && !t.documentId && !!t.workspace && object(d) &&
        text(d.sectionId) && !!d.sectionId && text(d.folder) && strings(d, "parentId", "filename", "untitledSuffix")) &&
      optional(t.documentId, id => typeof id === "string" && !!id && id.length <= 1024)) ||
    !strings(v, "title", "subtitle", "navigationKey", "aiPlaceholder") ||
    !optional(v.controls, a => array(a, c => tool(c) ||
      (v.kind === "list" && object(c) && c.kind === "filter" && validFilter(c.filter)))) ||
    !optional(v.status, s => object(s) && text(s.message) &&
      (s.kind === "loading" || s.kind === "empty" || s.kind === "error" || s.kind === "progress") &&
      optional(s.progress, n => typeof n === "number" && n >= 0 && n <= 1)) ||
    !optional(v.badge, (b) => object(b) && text(b.label) && strings(b, "icon"))
  )
    return false;
  switch (v.kind) {
    case "chat":
      return text(v.title) && strings(v, "placeholder") && optional(v.setupRequired, flag => typeof flag === "boolean") &&
        optional(v.resumeTask, flag => typeof flag === "boolean") &&
        optional(v.operation, op => object(op) && text(op.phase) &&
          ["history","files","continue","adjust","check","approval","pages","step","recover"].includes(op.phase) &&
          Number.isSafeInteger(op.startedAt) && optional(op.current, n => Number.isSafeInteger(n) && Number(n) > 0) &&
          optional(op.total, n => Number.isSafeInteger(n) && Number(n) > 0)) &&
        optional(v.remainingBytes, n => Number.isSafeInteger(n) && Number(n) >= 0) &&
        optional(v.remainingImageBytes, n => Number.isSafeInteger(n) && Number(n) >= 0) &&
        optional(v.imagePreview, f => chatImage(f, true)) &&
        optional(v.branchDraft, d => object(d) && text(d.text) &&
          optional(d.textFiles, a => array(a, chatTextFile)) &&
          optional(d.images, a => Array.isArray(a) && a.length <= 5 && a.every(f => chatImage(f, true)))) &&
        optional(v.textPreview, chatTextFile) &&
        optional(v.sessions, chatSessions) && optional(v.stopAction, validAction) && optional(v.attachAction, validAction) &&
        array(v.messages, m => object(m) && text(m.id) && rich(m) && strings(m, "author", "activityLabel", "notice") &&
          (m.role === "user" || m.role === "assistant" || m.role === "system") &&
          optional(m.activity, a => array(a, activity)) &&
          optional(m.actions, a => array(a, entry => validAction(entry) && object(entry) &&
            optional(entry.card, c => object(c) && text(c.pluginId) && text(c.title) && text(c.subtitle)))) &&
          optional(m.mentions, a => array(a, entry => object(entry) && text(entry.pluginId) && optional(entry.item, savedItem) && strings(entry, "tool") &&
            Number.isInteger(entry.start) && Number.isInteger(entry.end) && Number(entry.start) >= 0 &&
            Number(entry.end) > Number(entry.start) && Number(entry.end) <= String(m.body).length)) &&
          optional(m.textFiles, a => array(a, f => object(f) && text(f.name) && Number.isSafeInteger(f.sizeBytes))) &&
          optional(m.images, a => m.role === "user" && Array.isArray(a) && a.length <= 5 && a.every(f => chatImage(f))) &&
          optional(m.attachments, a => array(a, attachment)) &&
          optional(m.sources, a => array(a, s => object(s) && text(s.label) && text(s.url))));
    case "transform":
      return text(v.title) && text(v.value) && strings(v, "placeholder") && rich(v.result) &&
        optional(v.layout, l => l === "split" || l === "stacked") &&
        optional(v.debounceMs, ms => range(ms, 0, 60000)) &&
        optional(v.resultActions, a => array(a, validAction));
    case "grid":
      return optional(v.compact, b => typeof b === "boolean") && text(v.title) && range(v.columns, 1, 12) && strings(v, "searchValue", "searchPlaceholder") &&
        array(v.sections, s => object(s) && text(s.id) && text(s.title) && array(s.items, item =>
          object(item) && validItem(item) && strings(item, "emoji", "imageFileId") &&
          optional(item.swatch, c => typeof c === "string" && /^#[a-f0-9]{6}$/i.test(c))));
    case "calendar":
      return optional(v.headerActions, a => array(a, validAction)) &&
        optional(v.completedSection, s => object(s) && text(s.title) && disclosure(s.disclosure)) &&
        optional(v.batchActions, batchActions) && text(v.title) && date(v.date) && optional(v.agenda, b => typeof b === "boolean") &&
        optional(v.showCounts, b => typeof b === "boolean") && optional(v.filter, validFilter) && array(v.events, e =>
        object(e) && validItem(e) && date(e.date) && strings(e, "time", "color"));
    case "table":
      return text(v.title) && optional(v.pageSize, n => range(n, 1, 200)) &&
        Array.isArray(v.columns) && v.columns.length > 0 &&
        array(v.columns, c => object(c) && text(c.id) && text(c.label) &&
          optional(c.align, a => a === "left" || a === "right") && optional(c.width, n => range(n, 32, 800))) &&
        array(v.rows, r => object(r) && validItem(r) && object(r.cells) &&
          Object.values(r.cells).every(c => text(c) || Number.isFinite(c)) &&
          optional(r.trend, t => Array.isArray(t) && t.length <= 256 && t.every(Number.isFinite)));
    case "list":
      return (
        optional(v.settingsRowMenu, b => typeof b === "boolean") &&
        optional(v.batchActions, batchActions) &&
        optional(v.headerActions, a => array(a, validAction)) &&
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
          (e) => object(e) && text(e.title) && strings(e, "description", "icon") && optional(e.action, validAction),
        ) &&
        optional(v.filter, validFilter) &&
        array(
          v.sections,
          (s) =>
            object(s) && text(s.id) && text(s.title) && strings(s, "subtitle") &&
            optional(s.disclosure, disclosure) && array(s.items, validItem),
        )
      );
    case "form":
      return (
        text(v.title) &&
        optional(v.dirty, b => typeof b === "boolean") &&
        optional(v.confirmLeave, c => object(c) && !v.sensitiveSession && !v.recovery && !v.tab &&
          typeof v.dirty === "boolean" && optional(c.parentDirty, b => typeof b === "boolean") &&
          optional(c.cancelActionId, id => text(id) && id !== v.submitActionId &&
            Array.isArray(v.actions) && v.actions.some(a => a.id === id))) &&
        optional(v.editor, b => typeof b === "boolean") &&
        optional(v.layout, validLayout) &&
        optional(v.markdownDocument, flag => typeof flag === "boolean" && (!flag || v.layout === "document")) &&
        optional(v.markdownImages, location => v.markdownDocument === true && !v.sensitiveSession &&
          Array.isArray(v.fields) && v.fields.some(f => f?.kind === "textarea") && imageLocation(location)) &&
        strings(v, "notice") && optional(v.toolbar, a => array(a, validAction)) &&
        optional(v.outputs, rows => array(rows, r => object(r) && option(r) &&
          optional(r.action, validAction) && optional(r.highlighted, h => typeof h === "boolean"))) &&
        optional(v.statusBadge, b => object(b) && typeof b.label === "string" && !!b.label.trim() &&
          strings(b, "icon") && optional(b.color, semanticColor) &&
          optional(b.checkbox, c => object(c) && typeof c.checked === "boolean" && v.layout === "composer" &&
            text(c.actionId) && c.actionId !== v.submitActionId &&
            Array.isArray(v.fields) && v.fields.some(f => f?.kind === "text") &&
            Array.isArray(v.actions) && v.actions.filter(a => a.id === c.actionId).length === 1)) &&
        text(v.submitLabel) &&
        text(v.submitActionId) &&
        optional(v.footerActionIds, ids => Array.isArray(ids) && ids.length >= 1 && ids.length <= 2 &&
          ids[0] !== ids[1] && ids.every((id, i) => text(id) && id !== v.submitActionId &&
            Array.isArray(v.actions) && v.actions.filter(a => a.id === id).length === 1 &&
            (i === 0 || text(v.actions.find(a => a.id === id)?.icon)))) &&
        array(v.fields, field) &&
        (!Array.isArray(v.fields) || v.fields.every(f => (f.generator === undefined || v.sensitiveSession) && (!f.pickColor || !v.sensitiveSession))) &&
        optional(v.composition, c => v.layout === undefined && formComposition(c, v.fields)) &&
        optional(v.errors, (e) => object(e) && Object.values(e).every(text))
      );
    case "detail":
      return (
        text(v.title) &&
        rich(v) &&
        optional(v.toolbar, a => array(a, validAction)) &&
        optional(v.metadataStyle, style => style === "inline") &&
        optional(v.composition, c => object(c) && (c.kind === "inspector" || c.kind === "centered") &&
          text(c.icon) && strings(c, "footnote") && optional(c.actions, a => array(a, validAction))) &&
        array(v.metadata, m => object(m) && option(m) && optional(m.monospace, b => typeof b === "boolean") &&
          optional(m.selectable, b => typeof b === "boolean") &&
          optional(m.actions, a => array(a, validAction))) &&
        optional(v.attachments, a => array(a, attachment))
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
  return "Invalid plugin view. Check the view kind, required fields, controls and actions.";
}

export function validMessage(v: unknown): v is WorkerToHostMessage {
  if (
    !object(v) ||
    !optional(v.eventId, (id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)
  )
    return false;
  switch (v.type) {
    case "checkpoint":
      return Number.isSafeInteger(v.id) && strings(v, "snapshot", "error");
    case "ready":
      return v.protocolVersion === 1 && v.acknowledgesEvents === true;
    case "error":
      return text(v.message);
    case "render":
      return optional(v.reuseSidebar, flag=>typeof flag === "boolean") && view(v.view);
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
