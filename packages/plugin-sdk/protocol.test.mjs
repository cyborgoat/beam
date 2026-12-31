import assert from "node:assert/strict";
import test from "node:test";
import { validateRpc, validMessage, validToolReview, viewError } from "./src/protocol.ts";
import { reviewField, toolReview } from "./src/review.ts";
import { rebaseMarkdownImages } from "./src/markdownImages.ts";

test("moves only rebase real local Markdown images, including references", () => {
  const unchanged = [
    "[file](a.png)", "![web](https://example.com/img.jpg)", "![absolute](/tmp/image.jpg)",
    "![windows](C:\\photos\\sky.jpg)", "![uri](file:///Users/test/image.png)",
    "~~text~~ and " + String.fromCharCode(96) + "![](code.png)" + String.fromCharCode(96),
    "~~~md\n![test](fenced.jpg)\n~~~", "$![](formula.png)$", "[unused]: ../img.jpg",
  ].join("\n\n");
  assert.equal(rebaseMarkdownImages(unchanged, "a", "b"), unchanged);
  assert.equal(rebaseMarkdownImages('📷 ![one](<../assets/Hi there.png> "Title")\r\n![Photo][p]\r\n\r\n[P]: ../assets/猫.png',
    "Group", "Other\\Ideas"), '📷 ![one](<../../assets/Hi%20there.png> "Title")\r\n![Photo][p]\r\n\r\n[P]: ../../assets/%E7%8C%AB.png');
  assert.equal(rebaseMarkdownImages("![img][a] [link][a]\n\n[a]: a.png \"title\"", "x", ""),
    "![img](x/a.png \"title\") [link][a]\n\n[a]: a.png \"title\"");
  assert.equal(rebaseMarkdownImages("![a][] ![a]\n\n[a]: ../../external.jpg", "a", "b/c"),
    "![a][] ![a]\n\n[a]: ../../../external.jpg");
  assert.equal(rebaseMarkdownImages("[![](map%28a%29.png)](doc)", "A #1", ""), "[![](A%20%231/map%28a%29.png)](doc)");
});

test("registered commands require storage independently of live search", () => {
  const params = { change: "" };
  assert.equal(validateRpc("search.items", params, new Set(["storage"])), params);
  assert.throws(() => validateRpc("search.items", params, new Set(["search:live"])), /Missing permission/);
});

test("review metadata and its plain-text fallback show only changed fields", () => {
  const { review, detail } = toolReview({
    action: "Update", title: "Sample", summary: ["Workspace"], warnings: ["Also archives the original."],
    sections: [
      { kind: "fields", fields: [reviewField("Status", "Ready", "Draft", "green"), reviewField("Count", "2", "2")] },
      { kind: "tags", values: [], previous: ["pending"] },
      { kind: "text", previous: "Original", value: "" },
      { kind: "text", previous: "Unchanged", value: "Unchanged" },
      { kind: "list", items: [{ label: "Verified", checked: true }] },
    ],
  });
  assert.ok(validToolReview(review));
  assert.equal(review.sections.length, 4);
  assert.equal(review.sections[0].fields.length, 1);
  assert.match(detail, /Workspace\nAlso archives the original\.\nStatus · Draft → Ready\npending → None/);
  assert.match(detail, /Before\nOriginal\nAfter\nEmpty\n☑ Verified/);
  assert.doesNotMatch(detail, /Unchanged|Count/);
  for (const section of [
    { kind: "html", value: "invalid" },
    { kind: "fields", fields: [reviewField("Status", "Ready", undefined, "arbitrary")] },
    { kind: "list", items: [{ label: "Item", checked: 1 }] },
    { kind: "tags", values: ["ok"], previous: [null] },
  ]) assert.equal(validToolReview({ ...review, sections: [section] }), false);
});

const render = view => validMessage({ type: "render", view });

test("text insertion requires a labelled single-line value and a plain text input", () => {
  const form = field => render({ kind: "form", title: "Editor", submitActionId: "save", submitLabel: "Save",
    fields: [{ kind: "text", id: "value", label: "Value", value: "", ...field }] });
  const insertText = { label: "Insert", value: "sample" };
  assert.ok(form({ insertText }));
  assert.ok(!form({ insertText, masked: true }));
  assert.ok(!form({ insertText, kind: "tags" }));
  assert.ok(!form({ insertText: { ...insertText, value: "a\nb" } }));
  assert.ok(!form({ insertText: { value: "sample" } }));
});

test("settings row menus are optional and boolean", () => {
  const list = { kind: "list", sections: [] };
  assert.ok(render(list));
  assert.ok(render({ ...list, settingsRowMenu: true }));
  assert.ok(!render({ ...list, settingsRowMenu: "true" }));
});

test("trailing buttons can opt into hover visibility", () => {
  const list = showOnHover => ({ kind: "list", title: "Items", sections: [{ id: "items", title: "Group", items: [
    { id: "a", title: "A", trailingAction: { id: "star", label: "Star", showOnHover } },
  ] }] });
  assert.ok(render(list(true)));
  assert.ok(render(list(false)));
  assert.ok(!render(list("true")));
});

test("leave confirmation requires an ordinary editable form and a distinct cancel action", () => {
  const form = { kind: "form", title: "Edit", fields: [], dirty: true, submitLabel: "Save",
    submitActionId: "save", actions: [{ id: "back", label: "Cancel" }], confirmLeave: {} };
  assert.ok(render(form));
  assert.ok(render({ ...form, confirmLeave: { cancelActionId: "back", parentDirty: true } }));
  for (const confirmLeave of [{ cancelActionId: "save" }, { cancelActionId: "missing" }, { parentDirty: 1 }]) {
    assert.equal(render({ ...form, confirmLeave }), false);
  }
  assert.equal(render({ ...form, sensitiveSession: true }), false);
  assert.equal(render({ ...form, dirty: undefined }), false);
});
test("image previews and thumbnails only admit bounded inline stills", () => {
  const thumbnail = { name: "test.png", thumbnail: "data:image/png;base64,AAAA", width: 10, height: 10 };
  const image = { ...thumbnail, dataUrl: "data:image/jpeg;base64,AQ==" };
  const chat = { kind: "chat", title: "Chat", imagePreview: image, remainingImageBytes: 100,
    messages: [{ role: "user", id: "u", body: "", images: [thumbnail] }] };
  assert.ok(render(chat));
  const file = { name: "notes.txt", text: "test", sizeBytes: 4 };
  assert.ok(render({ ...chat, imagePreview: undefined, textPreview: file }));
  for (const url of ["https://example.org/picture.png", "file:///tmp/private", "data:image/svg+xml;base64,AAAA"]) {
    assert.ok(!render({ ...chat, imagePreview: undefined, textPreview: { ...file, dataUrl: url } }));
    assert.ok(!render({ ...chat, branchDraft: { text: "", textFiles: [{ ...file, dataUrl: url }] } }));
    assert.ok(!render({ ...chat, imagePreview: { ...image, dataUrl: url } }));
    assert.ok(!render({ ...chat, branchDraft: { text: "", images: [{ ...image, thumbnail: url }] } }));
    assert.ok(!render({ ...chat, messages: [{ ...chat.messages[0], images: [{ ...thumbnail, thumbnail: url }] }] }));
  }
});

test("agenda, sampler, generator and recovery are opt-in and type checked", () => {
  const field = { kind: "text", label: "Value", id: "value", value: "" };
  const form = { kind: "form", title: "Edit", fields: [field], submitLabel: "Save", submitActionId: "save" };
  const recovery = { key: "draft:example", value: "copy" };
  assert.ok(render({ ...form, recovery }));
  assert.ok(!render({ ...form, recovery: { key: "settings", value: "copy" } }));
  assert.ok(!render({ ...form, recovery, sensitiveSession: true }));
  const legacy = { ...form, sensitiveSession: true, fields: [{ ...field, masked: true, generator: true }] };
  assert.ok(render(legacy));
  assert.ok(!render({ ...legacy, sensitiveSession: false }));
  assert.ok(!render({ ...legacy, fields: [{ ...field, generator: true }] }));
  assert.ok(render({ ...legacy, privateSession: "open" }));
  assert.ok(!render({ ...legacy, privateSession: "draft" }));
  assert.ok(!render({ ...form, privateSession: "open" }));
  assert.ok(!render({ ...legacy, privateSession: "open", tab: { title: "", dirty: false } }));
  assert.ok(!render({ ...form, recovery, fields: [{ ...field, masked: true }] }));
  assert.ok(render({ ...form, fields: [{ ...field, pickColor: { id: "pick", label: "Pick" } }] }));
  assert.ok(!render({ ...form, fields: [{ ...field, pickColor: true }] }));
  assert.ok(render({ ...form, sensitiveSession: true, fields: [{ ...field, masked: true, generator: {length:20,groups:["Numbers"],excludeSimilar:false} }] }));
  assert.ok(!render({ ...form, fields: [{ ...field, generator: {length:20,groups:["Numbers"],excludeSimilar:false} }] }));
  const calendar = { kind: "calendar", title: "Schedule", date: "2026-12-23", events: [] };
  assert.ok(render({ ...calendar, agenda: true, showCounts: true }));
  assert.ok(!render({ ...calendar, showCounts: 1 }));
});

test("checklists require unique stable IDs and boolean completion", () => {
  const row = { id: "first", title: "Step", completed: false };
  const accepts = items => render({ kind: "form", title: "Sample", submitLabel: "Save", submitActionId: "save",
    fields: [{ kind: "checklist", id: "steps", label: "Steps", value: JSON.stringify(items) }] });
  assert.ok(accepts([row]));
  assert.equal(accepts([row, row]), false);
  assert.equal(accepts([{ ...row, completed: "false" }]), false);
});
test("command workers require v1 and event acknowledgements", () => {
  const ready = { type: "ready", protocolVersion: 1, acknowledgesEvents: true };
  assert.ok(validMessage(ready));
  assert.equal(validMessage({ ...ready, protocolVersion: 2 }), false);
  assert.equal(validMessage({ ...ready, protocolVersion: undefined }), false);
  assert.equal(validMessage({ ...ready, acknowledgesEvents: false }), false);
  assert.equal(validMessage({ type: "ready", protocolVersion: 1, capabilities: ["eventAck"] }), false);
  assert.equal(validMessage({ type: "error", message: "Test", eventId: 0 }), false);
});

test("plain and rich details use v1", () => {
  const detail = { kind: "detail", title: "Doc", metadata: [], body: "Hello" };
  assert.ok(render(detail));
  assert.ok(render({ ...detail, bodyFormat: "code", language: "ts", lineNumbers: true }));
  assert.ok(render({ ...detail, bodyFormat: "markdown", status: { kind: "loading", message: "Loading" } }));
  for (const invalid of [{ bodyFormat: "html" }, { lineNumbers: 1 }, { status: { kind: "error" } }]) {
    assert.equal(render({ ...detail, ...invalid }), false);
  }
});
test("plugin height hints must be positive finite numbers", () => {
  const view = { kind: "list", sections: [] };
  assert.ok(render(view));
  assert.ok(render({ ...view, preferredHeight: 600 }));
  for (const preferredHeight of [0, -1, Infinity, NaN, "600px"]) {
    assert.equal(render({ ...view, preferredHeight }), false);
  }
});
test("document layout is optional and validated", () => {
  const form = { kind: "form", title: "Draft", editor: true, submitLabel: "Save", submitActionId: "save",
    fields: [{ kind: "textarea", label: "Text", id: "body", value: "" }] };
  assert.ok(render(form));
  assert.ok(render({ ...form, layout: "document" }));
  assert.equal(render({ ...form, layout: "unknown" }), false);
});
test("composer accepts suggestions and diagnoses invalid hints", () => {
  const field = { kind: "text", id: "language", label: "Language", value: "", suggestions: ["rust"] };
  const view = { kind: "form", title: "Compose", editor: true, layout: "composer",
    submitLabel: "Save", submitActionId: "save", fields: [field, { kind: "textarea", id: "body", label: "Text", value: "" }] };
  assert.ok(render(view));
  const invalid = { ...view, fields: [{ ...field, suggestions: [12] }] };
  assert.equal(render(invalid), false);
  assert.match(viewError(invalid), /fields\[0\]/);
  assert.match(viewError({ ...view, layout: "unknown" }), /layout/);
  assert.match(viewError({ ...view, preferredHeight: 0 }), /preferredHeight/);
});
test("select fields require valid icon options", () => {
  const form = icon => render({ kind: "form", title: "Settings", submitLabel: "Save", submitActionId: "save",
    fields: [{ kind: "select", id: "badge", label: "Badge", style: "icons", value: "link",
      options: [{ value: "link", label: "Link", icon }] }] });
  assert.ok(form("link"));
  assert.equal(form({}), false);
});
test("list controls and actionable outputs are optional v1 extensions", () => {
  const list = { kind: "list", sections: [], trackSelection: true };
  const filter = { id: "language", label: "Language", value: "en", groups: [{ options: [{ value: "en", label: "English" }] }] };
  const action = { id: "apply", label: "Apply" };
  assert.ok(render({ ...list, controls: [{ kind: "filter", filter }, { kind: "action", action, disabled: false }] }));
  assert.equal(render({ ...list, controls: [{ kind: "filter", filter: { ...filter, groups: [null] } }] }), false);
  assert.equal(render({ ...list, controls: [{ kind: "action", action, disabled: "yes" }] }), false);
  assert.equal(render({ ...list, trackSelection: 1 }), false);
  const form = { kind: "form", title: "Example", fields: [], submitActionId: "save", submitLabel: "Save" };
  const row = { label: "Result", value: "Ready", action, highlighted: true };
  assert.ok(render({ ...form, outputs: [row] }));
  assert.equal(render({ ...form, outputs: [{ ...row, action: {} }] }), false);
  assert.equal(render({ ...form, outputs: [{ ...row, value: 12 }] }), false);
});

test("shared manifest fixtures match the SDK packager", async () => {
  const { validateManifest } = await import("../../scripts/plugin-manifest.mjs");
  const { default: fixtures } = await import("../../tests/fixtures/plugin-manifests.json", { with: { type: "json" } });
  for (const { valid, patch } of fixtures.cases) {
    const validate = () => validateManifest({ ...fixtures.base, ...patch }, "fixture");
    if (valid) assert.doesNotThrow(validate);
    else assert.throws(validate, /Invalid/);
  }
});

test("workspace views validate data and controls before rendering", () => {
  const title = "Fixture";
  const item = { id: "one", title };
  const controls = [{ kind: "combobox", id: "mode", label: "Mode", value: "a", options: [{ value: "a", label: "A" }] }];
  const date = "2028-02-29";
  const cases = [
    [{ kind: "chat", messages: [{ id: "1", role: "assistant", body: "Text" }] }, { messages: [{ id: "1", role: "other" }] }],
    [{ kind: "transform", value: "", result: { bodyFormat: "code", body: "a" } }, { debounceMs: -1 }],
    [{ kind: "grid", columns: 4, sections: [{ ...item, items: [item] }] }, { columns: 0 }],
    [{ kind: "calendar", date, events: [{ ...item, date, time: "12:30" }] }, { date: "2027-02-29" }],
    [{ kind: "table", columns: [{ id: "a", label: "A" }], rows: [{ ...item, cells: { a: 1 } }] },
      { rows: [{ ...item, cells: { a: {} } }] }],
  ];
  for (const [view, bad] of cases) {
    const fixture = { ...view, title, controls, status: { kind: "progress", message: "Working", progress: 0.2 } };
    assert.ok(render(fixture), view.kind);
    assert.equal(render({ ...fixture, ...bad }), false);
    assert.equal(render({ ...fixture, controls: [{ ...controls[0], options: [null] }] }), false);
    assert.equal(render({ ...fixture, status: { ...fixture.status, progress: 2 } }), false);
  }
});

test("chat context is optional and offsets stay inside the visible message", () => {
  const check = end => render({ kind: "chat", title: "AI", remainingBytes: 500,
    messages: [{ id: "1", role: "user", body: "@Board hi",
      mentions: [{ start: 0, end, pluginId: "board" }], textFiles: [{ name: "brief.txt", sizeBytes: 4 }] }] });
  assert.ok(check(6));
  assert.equal(check(15), false);
});

test("chat operations accept a known phase and numeric counts", () => {
  const check = operation => render({ kind: "chat", title: "Fixture", messages: [], operation });
  const op = { phase: "files", startedAt: 123, current: 1, total: 3 };
  assert.ok(check(op));
  assert.ok(!check({ ...op, current: -1 }));
  assert.ok(!check({ ...op, phase: "arbitrary" }));
});

test("chat activity accepts only typed display data", () => {
  const chat = activity => render({ kind: "chat", title: "Fixture", messages: [{ role: "assistant", id: "1", body: "", activity }] });
  assert.ok(chat([{ kind: "thinking", active: true, text: "Checking" },
    { kind: "tool", name: "preview", input: "{}", state: "unavailable" }]));
  assert.equal(chat([{ kind: "thinking", active: 1, text: "" }]), false);
  assert.equal(chat([{ kind: "tool", name: "preview", input: {}, state: "run" }]), false);
});

test("form controls keep string values", () => {
  const fields = ["time", "datetime", "checkbox", "slider"].map((kind, i) => ({
    kind, id: kind, label: kind, value: ["10:30", "2026-12-18T10:30", "false", "3"][i], min: 0, max: 5,
  }));
  const form = { kind: "form", title: "Fixture", submitLabel: "Save", submitActionId: "save", fields };
  assert.ok(render(form));
  assert.equal(render({ ...form, fields: [{ ...fields[2], value: true }] }), false);
  assert.equal(render({ ...form, fields: [{ ...fields[3], step: 0 }] }), false);
});

test("tab metadata and state transfer messages are bounded and typed", () => {
  const view = { kind: "detail", title: "Fixture", metadata: [], body: "Text" };
  const tab = { title: "Draft", documentId: "doc-a", dirty: true };
  assert.ok(render({ ...view, tab }));
  assert.ok(render({ ...view, toolbar: [{ id: "edit", label: "Edit" }] }));
  assert.equal(render({ ...view, toolbar: [{ label: "Edit" }] }), false);
  assert.equal(render({ ...view, tab: { ...tab, workspace: "book" } }), true);
  assert.equal(render({ ...view, tab: { ...tab, workspace: "" } }), false);
  assert.equal(render({ ...view, tab: { ...tab, workspace: 1 } }), false);
  const auto = { ...tab, openInWindow: true };
  const editor = { kind: "form", title: "Fixture", editor: true, layout: "document", tab: auto,
    markdownDocument: true, submitLabel: "Save", submitActionId: "save", fields: [] };
  assert.ok(render({ ...view, tab: auto }));
  assert.ok(render(editor));
  assert.equal(render({ ...editor, editor: false }), false);
  assert.equal(render({ ...editor, layout: "composer" }), false);
  assert.equal(render({ ...editor, markdownDocument: "yes" }), false);
  const document = { ...editor, fields: [
    { kind: "textarea", id: "body", label: "Markdown", value: "# Draft" },
  ] };
  assert.ok(render(document));
  const markdownImages = { workspace: "token", folder: "", assetFolder: "media/images" };
  assert.ok(render({ ...document, markdownImages }));
  assert.ok(render({ ...document, markdownImages: {workspace: "token", folder: "a\\b"} }));
  assert.equal(render({ ...editor, markdownImages }), false);
  for (const patch of [{ workspace: "" }, { folder: "/absolute" }, { folder: "a\\..\\b" }, { assetFolder: "../img" },
    { assetFolder: "C:/img" }, { assetFolder: "" }]) {
    assert.equal(render({ ...document, markdownImages: { ...markdownImages, ...patch } }), false);
  }
  assert.equal(render({ ...document, markdownImages, markdownDocument: false }), false);
  assert.equal(render({ ...document, markdownImages, sensitiveSession: true }), false);
  assert.equal(render({ ...view, tab: { ...tab, openInWindow: "yes" } }), false);
  const panel = { kind: "chat", title: "Chat", messages: [], tab: { ...tab, panel: true } };
  assert.ok(render(panel));
  assert.ok(render({ ...panel, setupRequired: true }));
  assert.equal(render({ ...panel, setupRequired: "yes" }), false);
  assert.equal(render({ ...panel, tab: { ...panel.tab, documentId: undefined } }), false);
  assert.equal(render({ ...view, tab: panel.tab }), false);
  for (const patch of [{ dirty: 1 }, { title: {} }, { documentId: "" }, { documentId: "x".repeat(1025) }]) {
    assert.equal(render({ ...view, tab: { ...tab, ...patch } }), false);
  }
  assert.ok(validMessage({ type: "checkpoint", id: 1, snapshot: "{}" }));
  assert.equal(validMessage({ type: "checkpoint", id: 1, snapshot: {} }), false);
});

test("chat sessions require distinct ids, an open active tab and valid actions", () => {
  const action = { id: "open", label: "Open" };
  const item = { id: "a", title: "Example", updatedAt: 10, state: "open" };
  const check = changes => render({ kind: "chat", title: "Fixture", messages: [], sessions: {
    activeId: "a", items: [item], select: action, close: action, archive: action, restore: action, delete: action, ...changes,
  } });
  assert.ok(check({}));
  assert.equal(check({ items: [item, item] }), false);
  assert.equal(check({ items: [{ ...item, state: "archived" }] }), false);
  assert.equal(check({ activeId: "missing" }), false);
  assert.equal(check({ delete: {} }), false);
  assert.ok(check({ rename: action }));
  assert.equal(check({ rename: {} }), false);
});

test("private forms support masked fields without suggestions", () => {
  const field = { kind: "text", id: "secret", label: "Secret", value: "", masked: true };
  const form = { kind: "form", title: "Unlock", sensitiveSession: true, fields: [field],
    submitLabel: "Unlock", submitActionId: "unlock" };
  assert.ok(render(form));
  assert.equal(render({ ...form, sensitiveSession: "true" }), false);
  assert.equal(render({ ...form, fields: [{ ...field, masked: 1 }] }), false);
  assert.equal(render({ ...form, fields: [{ ...field, suggestions: ["a"] }] }), false);
});

test("compact views validate controls, field coverage and preview actions", () => {
  const action = { id: "copy", label: "Copy", icon: "copy" };
  const composition = { kind: "grouped", icon: "server", titleField: "name",
    toggle: { field: "flag", icon: "star" }, groups: [[["host", "port"]], [["notes"]]] };
  const form = { kind: "form", title: "Record", submitLabel: "Save", submitActionId: "save", composition,
    fields: [
      ...["name", "host", "port"].map(id => ({ kind: "text", id, label: id, value: "" })),
      { kind: "checkbox", id: "flag", label: "Favorite", value: "false" },
      { kind: "textarea", id: "notes", label: "Notes", value: "", collapsed: true },
    ] };
  assert.ok(render(form));
  assert.ok(render({ ...form, sensitiveSession: true, privateSession: "draft" }));
  assert.ok(render({ ...form, composition: { kind: "centered", icon: "lock" } }));
  for (const groups of [[[["host"]]], [[["port", "port"], ["notes"]]], [[["host", "port", "notes"]]]]) {
    assert.equal(render({ ...form, composition: { ...composition, groups } }), false);
  }
  const field = { label: "Host", value: "example.org", monospace: true, actions: [action] };
  const detail = { kind: "detail", title: "Record", metadata: [field],
    composition: { kind: "inspector", icon: "server", actions: [action], footnote: "Today" } };
  const list = { kind: "list", sections: [], headerActions: [action], preview: { itemId: "a", detail } };
  assert.ok(render(list));
  const selectable = { ...detail, metadata: [{ ...field, selectable: true }] };
  assert.ok(render({ ...selectable, sensitiveSession: true }));
  assert.ok(render({ ...list, sensitiveSession: true, preview: { itemId: "a", detail: selectable } }));
  assert.equal(render({ ...detail, metadata: [{ ...field, selectable: "yes" }] }), false);
  assert.equal(render({ ...list, headerActions: [{}] }), false);
  assert.equal(render({ ...detail, metadata: [{ ...field, actions: [{}] }] }), false);
  const grid = { kind: "grid", title: "Picker", columns: 4, sections: [], compact: true };
  assert.ok(render(grid));
  assert.equal(render({ ...grid, compact: "true" }), false);
});

test("list and calendar batch actions validate completion filters and destructive confirmations", () => {
  const confirmation = { title: "Remove?", description: "Permanent", confirmLabel: "Remove" };
  for (const view of [{ kind: "list", sections: [] }, { kind: "calendar", date: "2026-12-23", events: [], title: "Schedule" }]) {
    const action = { id: "remove", label: "Remove", style: "destructive" };
    assert.ok(!render({ ...view, batchActions: [action] }));
    assert.ok(render({ ...view, batchActions: [{ ...action, confirmation }] }));
    assert.ok(!render({ ...view, batchActions: [{ ...action, completed: 1, confirmation }] }));
  }
});

test("section disclosures validate toggles and require destructive confirmations", () => {
  for (const view of [
    disclosure => ({ kind: "list", sections: [{ id: "s", title: "Section", items: [], disclosure }] }),
    disclosure => ({ kind: "calendar", title: "Schedule", date: "2026-12-23", events: [],
      completedSection: { title: "Section", disclosure } }),
  ]) {
    const toggle = { expanded: false, toggleActionId: "toggle" };
    const action = { id: "remove", label: "Remove", style: "destructive" };
    assert.ok(render(view(toggle)));
    assert.ok(!render(view({ ...toggle, expanded: 1 })));
    assert.ok(!render(view({ ...toggle, expanded: true, action })));
    assert.ok(render(view({ ...toggle, expanded: true, action: { ...action,
      confirmation: { title: "Remove?", description: "Permanent", confirmLabel: "Remove" } } })));
  }
});

test("navigation state is optional and strictly boolean", () => {
  for (const canGoBack of [true, false, undefined, "false", 1]) {
    const view = { kind: "list", sections: [], canGoBack };
    assert.equal(validMessage({ type: "render", view }), canGoBack === undefined || typeof canGoBack === "boolean");
  }
});

test("form status badges require a label and use semantic colors", () => {
  const form = { kind: "form", title: "Edit", fields: [], submitLabel: "Save", submitActionId: "save" };
  assert.ok(render({ ...form, statusBadge: { label: "Ready", icon: "check", color: "green" } }));
  for (const statusBadge of [{ label: " " }, { label: "Ready", icon: true }, { label: "Ready", color: "#fff" }]) {
    assert.ok(!render({ ...form, statusBadge }));
  }
});

test("title checkboxes require a boolean state and a unique composer action", () => {
  const form = { kind: "form", layout: "composer", title: "Edit", submitLabel: "Save", submitActionId: "save",
    fields: [{ kind: "text", id: "name", label: "Name", value: "" }],
    actions: [{ id: "activate", label: "Activate" }], statusBadge: { label: "Inactive", checkbox: { actionId: "activate", checked: false } } };
  assert.ok(render(form));
  assert.ok(!render({ ...form, statusBadge: { label: "Inactive", checkbox: { actionId: "activate", checked: "false" } } }));
  assert.ok(!render({ ...form, fields: [] }));
  assert.ok(!render({ ...form, layout: undefined }));
  assert.ok(!render({ ...form, actions: [] }));
  assert.ok(!render({ ...form, actions: [...form.actions, ...form.actions] }));
});

test("form footer references a labeled action and an optional distinct icon action", () => {
  const form = { kind: "form", title: "Edit", fields: [], submitLabel: "Save", submitActionId: "save",
    footerActionIds: ["apply", "clear"],
    actions: [{ id: "clear", label: "Clear", icon: "trash" }, { id: "apply", label: "Apply" }, { id: "save", label: "Save" }] };
  assert.ok(render(form));
  assert.ok(render({ ...form, footerActionIds: ["apply"] }));
  for (const footerActionIds of [[], ["save"], ["apply", "apply"], ["clear", "apply"], ["missing"], 42]) {
    assert.ok(!render({ ...form, footerActionIds }));
  }
  assert.ok(!render({ ...form, actions: [...form.actions, form.actions[0]] }));
});

test("sidebars accept virtual data and reject ambiguous or unbounded trees", () => {
  const render = sidebar => validMessage({type:"render",view:{kind:"detail",title:"Fixture",metadata:[],body:"",sidebar}});
  const item = {id:"a",title:"Example"};
  const tree = {id:"tree",kind:"tree",items:[{id:"group",title:"Group",children:[item]}]};
  const sidebar = {id:"navigation",title:"Browse",sections:[tree]};
  assert.ok(render(sidebar));
  const withRow = row => render({...sidebar,sections:[{...tree,items:[row]}]});
  const workspaceFiles = { workspace: "w", sectionId: tree.id, acceptDrops: true };
  assert.ok(render({...sidebar,workspaceFiles}));
  assert.ok(render({...sidebar,workspaceFiles:{...workspaceFiles,moveFolders:true,imageTabArgument:"preview"}}));
  assert.ok(!render({...sidebar,workspaceFiles:{...workspaceFiles,moveFolders:1}}));
  assert.ok(!render({...sidebar,workspaceFiles:{...workspaceFiles,copyRelativePath:"yes"}}));
  assert.ok(!render({...sidebar,workspaceFiles:{...workspaceFiles,imageTabArgument:false}}));
  assert.ok(withRow({...tree.items[0],workspaceFolder:"Group/Team"}));
  assert.ok(!withRow({...item,workspaceFolder:"Team"}));
  assert.ok(!withRow({...tree.items[0],workspaceFolder:"../private"}));
  assert.ok(!render({...sidebar,workspaceFiles:{...workspaceFiles,sectionId:"absent"}}));
  assert.ok(!render({...sidebar,workspaceFiles:{...workspaceFiles,acceptDrops:"yes"}}));
  assert.ok(render({...sidebar,workspaceFiles:{...workspaceFiles,trashAttachments:true}}));
  assert.ok(!render({...sidebar,workspaceFiles:{...workspaceFiles,trashAttachments:"yes"}}));
  assert.ok(render({...sidebar,workspaceFiles:{...workspaceFiles,renameAttachments:true}}));
  assert.ok(!render({...sidebar,workspaceFiles:{...workspaceFiles,renameAttachments:1}}));
  const preview = {...item,documentId:"doc",previewTab:true};
  assert.ok(withRow(preview));
  assert.ok(!withRow({...item,previewTab:true}));
  assert.ok(!withRow({...preview,children:[]}));
  assert.ok(!withRow({...preview,previewTab:"yes"}));
  assert.ok(render({...sidebar,search:"",sections:[{id:"list",kind:"list",items:[item]}]}));
  assert.ok(!render({...sidebar,sections:[tree,tree]}));
  assert.ok(!render({...sidebar,actions:[{id:"",label:"Missing ID"}]}));
  const rename = { id:"rename",label:"Rename",prompt:"Name",promptValue:"Folder" };
  assert.ok(withRow({...item,actions:[{...rename,rename:"file"}]}));
  assert.ok(withRow({...preview,actions:[{...rename,rename:"file",workspaceRevision:"r1"}]}));
  assert.ok(!withRow({...item,actions:[{...rename,rename:"folder",workspaceRevision:"r1"}]}));
  assert.ok(!withRow({...item,actions:[{...rename,rename:"file",promptValue:undefined}]}));
  const confirmation = { title:"Trash?", description:"Entry", confirmLabel:"Trash", value:"r1" };
  const trash = { id:"trash", label:"Trash", confirmation };
  assert.ok(withRow({...item,actions:[trash]}));
  assert.ok(!withRow({...item,actions:[{...rename,confirmation}]}));
  assert.ok(!withRow({...item,actions:[{...trash,chooseTarget:true}]}));
  assert.ok(!withRow({...item,actions:[{...trash,confirmation:{...confirmation,value:1}}]}));
  assert.ok(withRow({...item,actions:[rename,{ id:"trash",label:"Trash",style:"destructive" }]}));
  assert.ok(!withRow({...item,actions:[{ ...rename,prompt:undefined }]}));
  assert.ok(!withRow({...item,actions:[{ ...rename,style:"unknown" }]}));
  assert.ok(render({...sidebar,remappedIds: {a:"b",c:null}}));
  assert.ok(!render({...sidebar,remappedIds: {a:12}}));
  const draft = tab => validMessage({type:"render",view:{kind:"detail",title:"Fixture",metadata:[],body:"",sidebar,tab}});
  const tab = { title:"",dirty:false,workspace:"w",newTabArgument:"group",sidebarDraft:{sectionId:"tree",folder:"",untitledSuffix:".txt"} };
  assert.ok(draft(tab));
  assert.ok(!draft({...tab,documentId:"disk"}));
  assert.ok(!draft({...tab,workspace:undefined}));
  assert.ok(!draft({...tab,sidebarDraft:{folder:""}}));
  assert.ok(!render({...sidebar,sections:[{...tree,kind:"list"}]}));
  let child = item;
  for (let i=0;i<65;i++) child={id:String(i),title:"Nested",children:[child]};
  assert.ok(!render({...sidebar,sections:[{...tree,items:[child]}]}));
  assert.throws(()=>validateRpc("workspace.request",{request:"{}"},new Set()),/permission/);
});

test("workspace folder commands are scoped, preserve cancellation and explain invalid names", async () => {
  const {workspaceApi,workspaceNameError} = await import("./src/workspace.ts");
  const sent = [];
  const workspace = workspaceApi(async()=>true, async (raw,dialog) => {
    const data=JSON.parse(raw);
    sent.push([data,dialog]);
    return data.kind==="trash_folder" ? "false" : "null";
  },{});
  assert.equal(await workspace.renameFolder("w","Group","New"),null);
  assert.equal(await workspace.trashFolder("w","Group"),false);
  await workspace.revealFolder("w","Group");
  assert.deepEqual(sent,[
    [{kind:"rename_folder",workspace:"w",folder:"Group",name:"New"},true],
    [{kind:"trash_folder",workspace:"w",folder:"Group"},true],
    [{kind:"reveal_folder",workspace:"w",folder:"Group"},false],
  ]);
  assert.throws(()=>validateRpc("workspace.folder",{request:"{}"},new Set(["workspace:read"])),/permission/);
  assert.match(workspaceNameError("UI/UX","group name"),/group name.*\/.*UI-UX/);
  for (const invalid of ["","  ",".start","end.","COM0","nul.txt","aux .md","a\x7fb",'a"b',"a\\b"]) {
    assert.ok(workspaceNameError(invalid),invalid);
  }
  assert.equal(workspaceNameError("  设计 计划 📝  "),undefined);
});

test("workspace text and binary helpers serialize exact bytes and enforce bounds", async () => {
  const {workspaceApi} = await import("./src/workspace.ts");
  let saved;
  const api=workspaceApi(async()=>true,async request=>{
    const data=JSON.parse(request);
    if(data.kind==="read_bytes") return JSON.stringify({content:saved,revision:"r"});
    saved=data.content;
    return JSON.stringify("id");
  },{});
  const raw=Uint8Array.of(0,128,255);
  await api.writeBytes("id","rev",raw);
  assert.deepEqual((await api.readBytes("id")).bytes,raw);
  await assert.rejects(api.readText("id"));
  await api.writeText("id","rev","\uFEFFa\r\nλ");
  assert.equal((await api.readText("id")).body,"\uFEFFa\r\nλ");
  assert.throws(()=>api.writeBytes("id","r",new Uint8Array(8*1024*1024+1)),/8 MiB/);
});

test("workspace flags apply only to the active folder", async () => {
  const { workspaceApi } = await import("./src/workspace.ts");
  let listing = { items: [{ id: "a" }] };
  const data = new Map([["flag:other:star", "1"]]);
  const api = workspaceApi(async () => true, async () => JSON.stringify(listing), {
    set: (key, value) => data.set(key, value),
    get: key => data.get(key) ?? null,
    list: () => [...data.keys()],
    remove: key => data.delete(key),
  });
  await api.flags.set("a", "star", true);
  assert.ok(await api.flags.get("a", "star"));
  assert.deepEqual(await api.flags.list("star"), ["a"]);
  await assert.rejects(api.flags.get("other", "star"), /unavailable/);
  listing = null;
  await assert.rejects(api.flags.set("a", "star", false), /unavailable/);
  assert.deepEqual(await api.flags.list("star"), []);
});
