import {
  defineCommand,
  definePlugin,
  libraryFilter,
  shortcuts,
  type CommandContext,
  type NoteDocument,
  type NoteResults,
  type NoteItem,
  type ActionItem,
  type DetailView,
} from "@beam/plugin-sdk";

interface Draft {
  id?: string;
  revision?: string;
  title: string;
  body: string;
  folder: string;
  rename?: boolean;
}
interface State {
  data: NoteResults | null;
  query: string;
  filter: string;
  pins: Set<string>;
  selected?: string;
  preview?: { itemId: string; detail: DetailView; revision?: string };
  draft?: Draft;
  original?: string;
  reading?: boolean;
  conflict?: boolean;
  error?: string;
}
const choose = { id: "choose", label: "Choose Folder", icon: "folder" };
const create = { id: "note.new", label: "New Note", icon: "plus-circle", keybinding: shortcuts.new };
const refresh = { id: "refresh", label: "Refresh Notes", keybinding: shortcuts.refresh };
const open = { id: "open", label: "Open in Default Editor", keybinding: shortcuts.open };
const reveal = { id: "reveal", label: "Reveal in Folder" };
const toggle = { id: "preview", label: "Preview", icon: "eye" };
const reload = {
  id: "reload",
  label: "Reload",
  confirmation: {
    title: "Reload from disk?",
    description: "Your edits in Beam will be discarded.",
    confirmLabel: "Reload",
  },
};
const duplicate = { id: "duplicate", label: "Save a Copy" };
const filename = (path: string) => path.split(/[\\/]/).pop()!;
const folder = (path: string) => path.slice(0, Math.max(0, path.length - filename(path).length - 1));
const stem = (path: string) => filename(path).replace(/\.(md|markdown)$/i, "");
const dirty = (s: State) => JSON.stringify(s.draft) !== s.original;
function start(s: State, draft?: Draft) {
  s.draft = draft;
  s.original = JSON.stringify(draft);
  s.conflict = false;
  s.reading = false;
  s.error = undefined;
}
function add(s: State, title: string) {
  start(s, { title, folder: s.filter.startsWith("group:") ? s.filter.slice(6) : "", body: "" });
}
function fromFile(item: NoteItem, doc: NoteDocument): Draft {
  return { id: item.id, title: filename(item.path), folder: folder(item.path), ...doc };
}
function detail(title: string, body: string): DetailView {
  return {
    kind: "detail",
    title,
    body,
    bodyFormat: "markdown",
    metadata: [],
    status: body ? undefined : { kind: "empty", message: "Empty note" },
  };
}
async function preview(s: State, ctx: CommandContext) {
  const item = s.data?.items.find((x) => x.id === s.selected);
  s.preview = undefined;
  if (!item) return;
  const view = detail(filename(item.path), "");
  let revision: string | undefined;
  try {
    if (item.problem) throw new Error(item.problem);
    const doc = await ctx.notes.read(item.id);
    revision = doc.revision;
    Object.assign(view, detail(view.title, doc.body));
  } catch (error) {
    view.status = { kind: "error", message: String(error) };
  }
  s.preview = { itemId: item.id, detail: view, revision };
}
async function load(s: State, ctx: CommandContext, rescan = true) {
  s.data = await ctx.notes.search(s.query, rescan);
  if (!s.data) s.preview = undefined;
  if (!s.draft && (rescan || !s.preview)) await preview(s, ctx);
}
async function changed(s: State, ctx: CommandContext) {
  const d = s.draft;
  if (!d) return load(s, ctx);
  if (!d.id) return;
  try {
    const doc = await ctx.notes.read(d.id);
    if (doc.revision === d.revision) {
      s.conflict = false;
      return;
    }
    if (!dirty(s) && !d.rename) {
      start(s, { ...d, ...doc });
      return;
    }
  } catch {
    /* Keep the in-memory draft when the file disappears. */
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
async function save(s: State, ctx: CommandContext) {
  const d = s.draft;
  if (!d) return;
  if (!d.title.trim()) {
    s.error = d.rename ? "Enter a filename." : "Add a title to save your note.";
    return;
  }
  if ((!d.id || d.rename) && /^\.|\.$|[\\/:*?"<>|\x00-\x1f]/.test(d.title.trim())) {
    s.error = "Use a filename without slashes or reserved characters. Avoid leading or trailing dots.";
    return;
  }
  try {
    if (!d.id) await ctx.notes.create(s.data!.notebook, d.folder, d.title, d.body);
    else if (d.rename) {
      const id = await ctx.notes.rename(d.id, d.revision!, d.title);
      if (id !== d.id && s.pins.has(d.id)) {
        await pin(s, ctx, id, true);
        await pin(s, ctx, d.id, false);
      }
    } else await ctx.notes.save(d.id, d.revision!, d.body);
  } catch (error) {
    s.error = String(error);
    if (d.id) await changed(s, ctx);
    return;
  }
  start(s);
  if (ctx.commandId === "new") return ctx.popToRoot();
  if (!d.id || d.rename) {
    s.query = "";
    s.filter = "all";
  }
  await load(s, ctx);
}
function actions(item: NoteItem, pinned: boolean, revision?: string): ActionItem[] {
  return [
    ...(!item.problem ? [{ id: "note.edit", label: "Edit Note", keybinding: shortcuts.edit }] : []),
    open,
    reveal,
    { id: "pin", label: pinned ? "Unpin" : "Pin" },
    ...(!item.problem
      ? [
          { id: "copy", label: "Copy Markdown", keybinding: shortcuts.copy },
          { id: "rename", label: "Rename", keybinding: shortcuts.rename },
          {
            id: "trash",
            keybinding: shortcuts.delete,
            payload: revision,
            label: "Move to Trash",
            group: 2,
            style: "destructive" as const,
            confirmation: { title: "Move to Trash?", description: item.path, confirmLabel: "Move to Trash" },
          },
        ]
      : []),
  ];
}
const command = defineCommand<State>({
  async init(ctx) {
    const s: State = {
      query: ctx.commandId === "list" ? (ctx.argument ?? "") : "",
      filter: "all",
      pins: new Set(
        (await ctx.storage.list()).filter((key) => key.startsWith("pin-")).map((k) => k.slice(4)),
      ),
      data: null,
    };
    await load(s, ctx);
    if (s.data && ctx.commandId === "new") add(s, ctx.argument ?? "");
    return s;
  },
  render(s) {
    const d = s.draft;
    if (d) {
      if (s.reading)
        return {
          ...detail(d.title || "Preview", d.body),
          primaryAction: { id: "back", label: "Keep Editing" },
        };
      return {
        kind: "form",
        editor: true,
        layout: d.rename ? undefined : "document",
        badge: { icon: "book", label: "Quick Notes" },
        dirty: dirty(s),
        title: d.rename ? "Rename Note" : d.id ? d.title : "New Note",
        submitLabel: d.rename ? "Rename" : "Save Note",
        submitActionId: "save",
        notice:
          s.conflict && d.rename
            ? "File changed. Go back and reopen it before renaming."
            : s.conflict
              ? "This file changed or moved. Save a copy to keep your edits, or reload to discard them."
              : s.error,
        toolbar: d.rename ? undefined : s.conflict ? [reload, duplicate] : [toggle],
        actions: d.rename ? [] : [toggle, ...(d.id ? [reload, duplicate, open, reveal] : [])],
        fields: [
          ...(!d.id || d.rename
            ? [
                {
                  kind: "text" as const,
                  id: "title",
                  label: d.rename ? "Filename" : "Note title",
                  value: d.title,
                  autoFocus: d.rename || !d.title.trim(),
                  placeholder: d.rename ? "Filename" : "Note title",
                  required: true,
                },
              ]
            : []),
          ...(!d.id && s.data && s.data.folders.length > 0
            ? [
                {
                  kind: "select" as const,
                  id: "folder",
                  label: "Folder",
                  value: d.folder,
                  options: s.data.folders.map((value) => ({
                    value, label: value || "Notes folder", icon: "folder",
                  })),
                },
              ]
            : []),
          ...(!d.rename
            ? [
                {
                  kind: "textarea" as const,
                  id: "body",
                  label: "Markdown",
                  placeholder: "Start writing in Markdown…",
                  rows: d.id ? 12 : 7,
                  value: d.body,
                },
              ]
            : []),
        ],
      };
    }
    if (!s.data)
      return {
        kind: "list",
        title: "Quick Notes",
        searchValue: s.query,
        sections: [],
        primaryAction: choose,
        emptyState: {
          title: "Connect a notes folder",
          description:
            "Choose a folder to read and edit Markdown files. Beam searches titles and content in this folder and its subfolders.",
          action: choose,
        },
      };
    const filter = libraryFilter(s.filter, "All Notes", s.data.folders.filter(Boolean));
    const matches = s.data.items.filter(
      (x) =>
        filter.value === "all" ||
        (filter.value === "pinned" ? s.pins.has(x.id) : filter.value === "group:" + folder(x.path)),
    );
    const warning = s.data.warning
      ? "Some folders could not be read"
      : !s.data.watching
        ? "Use Refresh Notes to check for external changes"
        : undefined;
    return {
      kind: "list",
      title: "Quick Notes",
      searchValue: s.query,
      searchPlaceholder: "Search filenames and Markdown…",
      filter,
      split: true,
      preview: s.preview,
      header: warning ? { title: warning } : undefined,
      actions: [create, refresh],
      primaryAction: create,
      emptyState: {
        title: s.query || filter.value !== "all" ? "No matching notes" : "No Markdown notes yet",
        description: s.query || filter.value !== "all"
          ? "Try another search or switch to All Notes."
          : "Create a note here or add Markdown files to your connected folder.",
        action: create,
      },
      sections: [true, false]
        .map((pinned) => ({
          id: String(pinned),
          title: pinned ? "Pinned" : "Recently modified",
          items: matches
            .filter((x) => s.pins.has(x.id) === pinned)
            .map((x) => ({
              id: x.id,
              title: stem(x.path),
              subtitle: x.problem || folder(x.path) || new Date(x.modified).toLocaleDateString(),
              leading: { kind: "icon" as const, icon: pinned ? "star" : "file" },
              actions: actions(x, pinned, s.preview?.itemId === x.id ? s.preview.revision : undefined),
            })),
        }))
        .filter((section) => section.items.length),
    };
  },
  async onEvent(e, s, ctx) {
    if (e.type === "notes_change") return changed(s, ctx);
    if (e.type === "pop") {
      if (s.reading) {
        s.reading = false;
        return;
      }
      if (!s.draft || ctx.commandId === "new") return ctx.popToRoot();
      start(s);
      return load(s, ctx);
    }
    if (e.type === "selection_change" && !s.draft) {
      s.selected = e.itemId;
      return preview(s, ctx);
    }
    if (e.type === "search_change") {
      s.query = e.value;
      return load(s, ctx, false);
    }
    if (e.type === "filter_change") {
      s.filter = e.value;
      return;
    }
    if (e.type === "form_change" && s.draft) {
      s.error = undefined;
      s.draft = { ...s.draft, [e.fieldId]: e.value };
      return;
    }
    if (e.type === "form_submit") return save(s, ctx);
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
        return add(s, s.query);
      case "refresh":
        return load(s, ctx);
      case "preview":
        s.reading = true;
        return;
      case "back":
        s.reading = false;
        return;
      case "reload":
        if (d?.id && e.confirmed) start(s, { ...d, ...(await ctx.notes.read(d.id)) });
        return;
      case "duplicate":
        if (d) {
          start(s, { title: stem(d.title) + " copy", body: d.body, folder: d.folder });
          s.original = "";
        }
        return;
    }
    const id = d?.id ?? e.itemId;
    if (!id) return;
    if (e.actionId === "open" || e.actionId === "reveal") return ctx.notes.open(id, e.actionId === "reveal");
    if (e.actionId === "pin") return pin(s, ctx, id, !s.pins.has(id));
    const item = s.data?.items.find((x) => x.id === id);
    if (!item) return;
    const doc = await ctx.notes.read(id);
    switch (e.actionId) {
      case "copy":
        return ctx.copyText(doc.body);
      case "note.edit":
        return start(s, fromFile(item, doc));
      case "rename":
        return start(s, { ...fromFile(item, doc), rename: true });
      case "trash":
        if (e.confirmed) {
          if (typeof e.payload !== "string") throw new Error("Refresh the note before moving it to Trash.");
          await ctx.notes.trash(id, e.payload);
          if (s.pins.has(id)) await pin(s, ctx, id, false);
          await load(s, ctx);
        }
        return;
    }
  },
});
definePlugin({ preferredHeight: 620, commands: { list: command, new: command } });
