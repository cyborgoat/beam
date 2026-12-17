import {
  defineCommand, definePlugin, parseTags, shortcuts,
  type ActionItem, type CommandContext, type DetailView, type FormView,
  type ListFilter, type MarkdownDocument, type NoteItem, type NoteResults,
} from "@beam/plugin-sdk";

interface Draft {
  id?: string;
  revision?: string;
  title: string;
  extension: string;
  body: string;
  header: string;
  folder: string;
  tags: string;
  modified?: number;
}
interface State {
  data: NoteResults | null;
  query: string;
  filter: string;
  pins: Set<string>;
  selected?: string;
  preview?: { itemId: string; detail: DetailView; revision?: string };
  draft?: Draft;
  original?: Draft;
  focus?: string;
  reading?: boolean;
  full?: boolean;
  conflict?: boolean;
  error?: string;
  group?: { name: string; parent: string; error?: string };
  structured: boolean;
}
const choose = { id: "choose", label: "Choose Folder", icon: "folder" };
const create = { id: "note.new", label: "New Note", icon: "plus-circle", keybinding: shortcuts.new, group: 3 };
const newGroup = { id: "newGroup", label: "New Group", icon: "folder", group: 3 };
const refresh = { id: "refresh", label: "Refresh Notes", keybinding: shortcuts.refresh, group: 3 };
const open = { id: "open", label: "Open in Default Editor", keybinding: shortcuts.open, group: 2 };
const reveal = { id: "reveal", label: "Reveal in Folder", icon: "folder", group: 2 };
const edit = { id: "note.edit", label: "Edit Note", keybinding: shortcuts.edit };
const toggle = { id: "preview", label: "Preview", icon: "eye" };
const reload = {
  id: "reload", label: "Reload",
  confirmation: { title: "Reload from disk?", description: "Your edits in Beam will be discarded.", confirmLabel: "Reload" },
};
const duplicate = { id: "duplicate", label: "Save a Copy", keybinding: shortcuts.duplicate };
const filename = (path: string) => path.split(/[\\/]/).pop()!;
const folder = (path: string) => path.slice(0, Math.max(0, path.length - filename(path).length - 1));
const stem = (path: string) => filename(path).replace(/\.(md|markdown)$/i, "");
const groupName = (path: string) => path.replaceAll("\\", "/") || "Ungrouped";
const selectedFolder = (s: State) => s.filter.startsWith("group:") ? s.filter.slice(6) : "";
const tagValue = (tags: string[]) => tags.length ? tags.join(",") + "," : "";
const find = (s: State, id?: string) => s.data?.items.find(item => item.id === id);
const dirty = (s: State) => JSON.stringify(s.draft) !== JSON.stringify(s.original);
const invalid = (name: string) => !name.trim() || /^\.|\.$|[\\/:*?"<>|\x00-\x1f]/.test(name.trim());

function start(s: State, draft?: Draft, focus?: string) {
  s.draft = s.original = draft;
  s.focus = focus;
  s.conflict = s.reading = s.full = false;
  s.error = undefined;
}
function add(s: State, title: string) {
  const tags = s.filter.startsWith("tag:") ? [s.filter.slice(4)] : [];
  start(s, { title, folder: selectedFolder(s), body: "", extension: "", header: "", tags: tagValue(tags) });
}
function copyDraft(s: State, d: Draft) {
  start(s, { ...d, id: undefined, revision: undefined, modified: undefined, title: d.title + " copy" }, "title");
  s.original = undefined;
}
async function read(s: State, ctx: CommandContext, id: string): Promise<MarkdownDocument> {
  if (s.structured) return ctx.notes.readDocument(id);
  return { ...await ctx.notes.read(id), tags: [], header: "" };
}
function fromFile(item: NoteItem, doc: MarkdownDocument): Draft {
  const title = stem(item.path);
  return {
    id: item.id, title, extension: filename(item.path).slice(title.length), folder: folder(item.path),
    modified: item.modified, ...doc, tags: tagValue(doc.tags),
  };
}
function detail(d: Draft): DetailView {
  const tags = parseTags(d.tags);
  return {
    kind: "detail", title: d.title || "Preview", body: d.body, bodyFormat: "markdown",
    metadataStyle: "inline",
    metadata: [
      { label: "Group", value: groupName(d.folder) },
      ...(d.modified ? [{ label: "Modified", value: new Date(d.modified).toLocaleDateString() }] : []),
      { label: "Tags", value: tags.length ? tags.map(tag => "#" + tag).join("  ") : "None", color: tags.length ? "blue" : "muted" },
    ],
    status: d.body ? undefined : { kind: "empty", message: "Empty note" },
  };
}

async function preview(s: State, ctx: CommandContext) {
  const item = find(s, s.selected);
  s.preview = undefined;
  if (!item) { s.full = false; return; }
  try {
    const problem = item.problem || item.metadataError;
    if (problem) throw new Error(problem);
    const doc = await read(s, ctx, item.id);
    s.preview = { itemId: item.id, detail: detail(fromFile(item, doc)), revision: doc.revision };
  } catch (error) {
    s.preview = { itemId: item.id, detail: {
      kind: "detail", title: stem(item.path), metadata: [{ label: "Group", value: groupName(folder(item.path)) }],
      status: { kind: "error", message: String(error) },
    }};
  }
}
async function load(s: State, ctx: CommandContext, rescan = true) {
  s.data = await ctx.notes.search(s.query, rescan);
  if (s.data && s.filter !== "all") s.filter = filterFor(s.data, s.filter).value;
  if (!s.data || !find(s, s.selected)) s.preview = undefined;
  if (!s.draft && (rescan || !s.preview)) await preview(s, ctx);
}
async function changed(s: State, ctx: CommandContext) {
  const d = s.draft;
  if (!d) return load(s, ctx);
  if (!d.id) return;
  try {
    const doc = await read(s, ctx, d.id);
    if (doc.revision === d.revision) {
      s.conflict = false;
      return;
    }
    if (!dirty(s)) {
      s.original = s.draft = { ...d, ...doc, tags: tagValue(doc.tags) };
      s.conflict = false;
      return;
    }
  } catch {
    // Keep the in-memory draft if the note moves or disappears.
  }
  s.conflict = true;
}
async function pin(s: State, ctx: CommandContext, id: string, on: boolean) {
  const key = "pin-" + id;
  if (on) {
    await ctx.storage.set(key, "1");
    s.pins.add(id);
  } else {
    await ctx.storage.remove(key);
    s.pins.delete(id);
  }
}
function beginGroup(s: State) {
  s.group = { name: "", parent: s.draft?.folder ?? selectedFolder(s) };
}
async function saveGroup(s: State, ctx: CommandContext) {
  const g = s.group!;
  if (invalid(g.name)) {
    g.error = "Enter a group name without slashes, reserved characters or leading or trailing dots.";
    return;
  }
  try {
    const path = await ctx.notes.createFolder(s.data!.notebook, g.parent, g.name);
    if (s.draft) s.draft = { ...s.draft, folder: path };
    else { s.filter = "group:" + path; s.query = ""; }
    s.group = undefined;
    await load(s, ctx);
  } catch (error) {
    if (!s.group) throw error;
    g.error = String(error);
  }
}
async function save(s: State, ctx: CommandContext) {
  const d = s.draft;
  if (!d || s.conflict) return;
  if (invalid(d.title)) {
    s.error = "Enter a title without slashes, reserved characters or leading or trailing dots.";
    return;
  }
  const name = d.title.trim();
  const title = d.extension && name !== s.original?.title && /\.(md|markdown)$/i.test(name)
    ? name.replace(/\.(md|markdown)$/i, d.extension) : name + d.extension;
  let id = d.id;
  try {
    const input = { notebook: s.data!.notebook, folder: d.folder, title, tags: parseTags(d.tags), body: d.body };
    if (s.structured) {
      id = d.id ? await ctx.notes.updateDocument(d.id, d.revision!, input)
        : await ctx.notes.createDocument(input, d.header);
    } else if (d.id) await ctx.notes.save(d.id, d.revision!, d.body);
    else id = await ctx.notes.create(input.notebook, d.folder, title, d.body);
  } catch (error) {
    s.error = String(error);
    if (d.id) await changed(s, ctx);
    return;
  }
  start(s);
  if (d.id && id && id !== d.id && s.pins.has(d.id)) {
    try {
      await pin(s, ctx, id, true);
      await pin(s, ctx, d.id, false);
    } catch { await ctx.showToast("Saved note, but could not transfer its pin."); }
  }
  if (ctx.commandId === "new") return ctx.popToRoot();
  if (id !== d.id) {
    s.query = "";
    if (s.filter.startsWith("group:")) s.filter = "group:" + d.folder;
    else if (s.filter === "pinned" && !d.id) s.filter = "all";
  }
  if (s.filter.startsWith("tag:") && !hasTag(d.tags, s.filter.slice(4))) s.filter = "all";
  s.selected = id;
  await load(s, ctx);
}
function hasTag(tags: string[] | string, value: string) {
  return (typeof tags === "string" ? parseTags(tags) : tags).some(tag => tag.toLowerCase() === value.toLowerCase());
}
function actions(s: State, item: NoteItem, previewFirst: boolean): ActionItem[] {
  const pinned = s.pins.has(item.id);
  const pinAction = { id: "pin", label: pinned ? "Unpin" : "Pin", icon: "star", group: 1 };
  if (item.problem || item.metadataError) return [open, reveal, pinAction];
  const view = { id: "view", label: "Preview Note", icon: "eye" };
  return [
    ...(previewFirst ? [view, edit] : [edit, view]),
    ...(s.structured ? [
      { id: "title", label: "Rename", keybinding: shortcuts.rename },
      { id: "folder", label: "Move to Group", icon: "folder", group: 1 },
      { id: "tags", label: "Edit Tags", icon: "tag", group: 1 },
    ] : []),
    pinAction,
    { id: "copy", label: "Copy Markdown", keybinding: shortcuts.copy, group: 2 },
    { ...duplicate, label: "Duplicate", group: 2 }, open, reveal,
    {
      id: "trash", keybinding: shortcuts.delete, label: "Move to Trash", group: 4, style: "destructive",
      payload: s.preview?.itemId === item.id ? s.preview.revision : undefined,
      confirmation: { title: "Move to Trash?", description: item.path, confirmLabel: "Move to Trash" },
    },
  ];
}
function groupOptions(data: NoteResults) {
  return data.folders.map(value => ({ value, label: groupName(value), icon: "folder" }));
}
function filterFor(data: NoteResults, value: string): ListFilter {
  const groups = [
    { options: [{ value: "all", label: "All Notes" }, { value: "pinned", label: "Pinned", icon: "star" },
      { value: "group:", label: "Ungrouped", icon: "inbox" }] },
    { title: "Groups", options: data.folders.filter(Boolean).map(path => ({
      value: "group:" + path, label: groupName(path), icon: "folder",
    })) },
    { title: "Tags", options: (data.tags ?? []).map(tag => ({ value: "tag:" + tag, label: "#" + tag, icon: "tag" })) },
  ].filter(group => group.options.length);
  const option = groups.flatMap(g => g.options).find(o => o.value === value) ?? groups[0].options[0];
  return {
    id: "library", ...option, searchable: true, placeholder: "Find a group or tag…",
    groups: groups.map(group => ({ ...group, options: group.options.map(o => ({ ...o, checked: o.value === option.value })) })),
  };
}
const createOption = ":new:";
function editor(s: State, d: Draft, capabilities: readonly string[]): FormView {
  const options = groupOptions(s.data!);
  if (s.structured) options.push({ value: createOption, label: "New Group…", icon: "plus-circle" });
  const canOrganize = s.structured || !d.id;
  return {
    kind: "form", editor: true, layout: capabilities.includes("document") ? "document" : undefined,
    badge: { icon: "book", label: "Quick Notes" }, dirty: dirty(s),
    title: d.id ? (s.structured ? "Edit Note" : d.title) : "New Note",
    submitLabel: s.conflict ? "Save a Copy" : "Save Note", submitActionId: s.conflict ? "duplicate" : "save",
    notice: s.conflict ? "File changed or moved. Save a copy to keep your edits, or reload to discard them."
      : s.error || (!s.structured ? "Update Beam to organize notes with groups and tags." : undefined),
    toolbar: s.conflict ? [reload] : [toggle],
    actions: [toggle, ...(s.structured ? [newGroup] : []), ...(d.id ? [reload, duplicate, open, reveal] : [])],
    fields: [
      ...(canOrganize ? [{
        kind: "text" as const, id: "title", label: "Note title", value: d.title,
        autoFocus: s.focus === "title" || !d.title, placeholder: "Note title", required: true,
      }] : []),
      ...(s.structured ? [{
        kind: capabilities.includes("tags") ? "tags" as const : "text" as const,
        id: "tags", label: "Tags", value: d.tags, suggestions: s.data!.tags,
        placeholder: capabilities.includes("tags") ? "Add a tag…" : "Comma-separated tags",
        autoFocus: s.focus === "tags",
      }] : []),
      { kind: "textarea", id: "body", label: "Markdown", placeholder: "Start writing in Markdown…", rows: 8, value: d.body },
      ...(canOrganize ? [{
        kind: "select" as const, id: "folder", label: "Group", value: d.folder, options, autoFocus: s.focus === "folder",
      }] : []),
    ],
  };
}

const command = defineCommand<State>({
  async init(ctx) {
    const s: State = {
      query: ctx.commandId === "list" ? (ctx.argument ?? "") : "",
      filter: "all",
      pins: new Set((await ctx.storage.list()).filter(key => key.startsWith("pin-")).map(key => key.slice(4))),
      data: null, structured: ctx.capabilities.includes("noteMetadata"),
    };
    await load(s, ctx);
    if (s.data && ctx.commandId === "new") add(s, ctx.argument ?? "");
    return s;
  },
  render(s, ctx) {
    const data = s.data;
    if (!data) return {
      kind: "list", title: "Quick Notes", searchValue: s.query, sections: [], primaryAction: choose,
      emptyState: { title: "Connect a notes folder", action: choose,
        description: "Choose a folder to browse Markdown files and use its subfolders as groups." },
    };
    if (s.group) return {
      kind: "form", title: "New Group", submitLabel: "Create Group", submitActionId: "createGroup",
      notice: s.group.error, dirty: !!s.group.name,
      fields: [
        { kind: "text", id: "name", label: "Group name", value: s.group.name, placeholder: "Design", required: true },
        { kind: "select", id: "parent", label: "Create inside", value: s.group.parent,
          options: groupOptions(data).map(option => option.value ? option : { ...option, label: "Notes folder" }) },
      ],
    };
    if (s.draft) {
      if (s.reading) return { ...detail(s.draft), primaryAction: { id: "back", label: "Keep Editing" } };
      return editor(s, s.draft, ctx.capabilities);
    }
    if (s.full && s.preview) return {
      ...s.preview.detail, primaryAction: edit, actions: [edit, open, reveal],
    };
    const filter = filterFor(data, s.filter);
    // Launcher results pass the exact relative path, even when filenames repeat.
    const exact = data.items.find(item => item.path === s.query);
    const matches = (exact ? [exact] : data.items).filter(item => {
      if (filter.value === "pinned") return s.pins.has(item.id);
      if (filter.value.startsWith("tag:")) return hasTag(item.tags ?? [], filter.value.slice(4));
      return filter.value === "all" || filter.value === "group:" + folder(item.path);
    });
    const alphabetical = ctx.preferences.sort_order === "Title";
    if (alphabetical) matches.sort((a, b) => stem(a.path).localeCompare(stem(b.path)));
    const sidePreview = ctx.preferences.side_preview !== "false" || !ctx.capabilities.includes("trackSelection");
    const warning = data.warning ? "Some folders could not be read"
      : !data.watching ? "Use Refresh Notes to check for external changes" : undefined;
    const filtered = s.query || filter.value !== "all";
    return {
      kind: "list", title: "Quick Notes", searchValue: s.query,
      searchPlaceholder: "Search notes, groups, or #tags…", filter,
      split: sidePreview, trackSelection: !sidePreview, preview: sidePreview ? s.preview : undefined,
      header: warning ? { title: warning } : undefined,
      actions: [create, ...(s.structured ? [newGroup] : []), refresh], primaryAction: create,
      emptyState: {
        title: filtered ? "No matching notes" : "No Markdown notes yet",
        description: filtered ? "Create a note here or switch to All Notes." : "Create your first note or add Markdown files to your folder.",
        action: create,
      },
      sections: [true, false].map(pinned => ({
        id: String(pinned), title: pinned ? "Pinned" : alphabetical ? "Notes" : "Recently modified",
        items: matches.filter(item => s.pins.has(item.id) === pinned).map(item => {
          const tags = item.tags ?? [];
          return {
            id: item.id, title: stem(item.path),
            subtitle: groupName(folder(item.path)) + (item.problem || item.metadataError ? " · Read only" : ""),
            leading: { kind: "icon" as const, icon: pinned ? "star" : "file", color: pinned ? "amber" as const : "muted" as const },
            accessories: tags.length ? [
              { text: "#" + tags[0], color: "blue" as const, tooltip: tags.join(", ") },
              ...(tags.length > 1 ? [{ text: "+" + (tags.length - 1), tooltip: tags.slice(1).join(", ") }] : []),
            ] : undefined,
            actions: actions(s, item, ctx.preferences.primary_action === "Preview Note"),
          };
        }),
      })).filter(section => section.items.length),
    };
  },
  async onEvent(e, s, ctx) {
    if (e.type === "notes_change") return changed(s, ctx);
    if (e.type === "pop") {
      if (s.group) { s.group = undefined; return; }
      if (s.full || s.reading) { s.full = s.reading = false; return; }
      if (!s.draft || ctx.commandId === "new") return ctx.popToRoot();
      start(s);
      return load(s, ctx);
    }
    if (e.type === "selection_change" && !s.draft && !s.full && !s.group) {
      s.selected = e.itemId;
      return preview(s, ctx);
    }
    if (e.type === "search_change") {
      s.query = e.value;
      return load(s, ctx, false);
    }
    if (e.type === "filter_change") { s.filter = e.value; return; }
    if (e.type === "form_change") {
      if (s.group) {
        s.group = { ...s.group, [e.fieldId]: e.value, error: undefined };
      } else if (s.draft) {
        if (e.fieldId === "folder" && e.value === createOption) return beginGroup(s);
        s.error = undefined;
        s.draft = { ...s.draft, [e.fieldId]: e.value };
      }
      return;
    }
    if (e.type === "form_submit") {
      if (s.group) return saveGroup(s, ctx);
      if (e.actionId === "duplicate" && s.draft) return copyDraft(s, s.draft);
      return save(s, ctx);
    }
    if (e.type !== "action") return;
    const d = s.draft;
    switch (e.actionId) {
      case "choose":
        if (await ctx.notes.choose()) {
          await load(s, ctx);
          if (ctx.commandId === "new") add(s, ctx.argument ?? "");
        }
        return;
      case create.id:
        return add(s, s.query.includes("#") || invalid(s.query) || /\.(md|markdown)$/i.test(s.query) ? "" : s.query);
      case newGroup.id:
        return beginGroup(s);
      case "refresh":
        return load(s, ctx);
      case "preview":
        s.reading = true;
        return;
      case "back":
        s.reading = false;
        return;
      case "reload":
        if (d?.id && e.confirmed) {
          const doc = await read(s, ctx, d.id);
          start(s, { ...s.original!, ...doc, tags: tagValue(doc.tags) });
        }
        return;
      case "duplicate":
        if (d) return copyDraft(s, d);
    }
    const id = d?.id ?? e.itemId ?? s.selected;
    if (!id) return;
    if (e.actionId === "open" || e.actionId === "reveal") return ctx.notes.open(id, e.actionId === "reveal");
    if (e.actionId === "pin") return pin(s, ctx, id, !s.pins.has(id));
    const item = find(s, id);
    if (!item) return;
    if (e.actionId === "trash") {
      if (e.confirmed) {
        if (typeof e.payload !== "string") throw new Error("Refresh the note before moving it to Trash.");
        await ctx.notes.trash(id, e.payload);
        if (s.pins.has(id)) await pin(s, ctx, id, false);
        await load(s, ctx);
      }
      return;
    }
    s.selected = id;
    if (e.actionId === "view") {
      await preview(s, ctx);
      s.full = true;
      return;
    }
    const doc = await read(s, ctx, id);
    if (e.actionId === "copy") return ctx.copyText(doc.body);
    const draft = fromFile(item, doc);
    if (e.actionId === "duplicate") return copyDraft(s, draft);
    start(s, draft, e.actionId);
  },
});
definePlugin({ preferredHeight: 620, commands: { list: command, new: command } });
