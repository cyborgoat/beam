import {
  defineCommand,
  definePlugin,
  libraryFilter,
  matchesQuery,
  shortcuts,
  type CommandContext,
  type DetailView,
  type ActionItem,
} from "@beam/plugin-sdk";

interface Snippet {
  id: string;
  version: 1;
  title: string;
  body: string;
  category: string;
  tags: string;
  format: string;
  language: string;
  pinned: boolean;
}
interface State {
  items: Snippet[];
  query: string;
  filter: string;
  selected?: string;
  draft?: Snippet;
  original?: string;
  full?: Snippet;
  prompt?: { item: Snippet; values: Record<string, string> };
  error?: string;
}
const create: ActionItem = {
  id: "snippet.new",
  label: "New Snippet",
  icon: "plus-circle",
  keybinding: shortcuts.new,
};
const copy = { id: "copy", label: "Copy Snippet", keybinding: shortcuts.copy };
const blank = (title = "", format = "Text"): Snippet => ({
  version: 1,
  id: "snippet-" + crypto.randomUUID(),
  title,
  body: "",
  category: "",
  tags: "",
  language: "",
  format,
  pinned: false,
});
function edit(s: State, draft: Snippet) {
  s.draft = draft;
  s.original = JSON.stringify(draft);
  s.full = undefined;
}
function detail(item: Snippet): DetailView {
  return {
    kind: "detail",
    title: item.title,
    body: item.body,
    bodyFormat: item.format === "Code" ? "code" : "text",
    language: item.language?.trim().toLowerCase() || undefined,
    metadata: [
      { label: "Format", value: item.format },
      ...(item.tags ? [{ label: "Tags", value: item.tags }] : []),
    ],
    primaryAction: copy,
  };
}
const token = /\{([a-zA-Z][a-zA-Z0-9_]*)\}/g;
async function copySnippet(item: Snippet, s: State, ctx: CommandContext) {
  let text = item.body;
  if (item.format === "Template") {
    const now = new Date();
    const builtins = new Map([
      ["date", now.toLocaleDateString()],
      ["time", now.toLocaleTimeString()],
      ["datetime", now.toLocaleString()],
    ]);
    const names = [
      ...new Set(Array.from(text.matchAll(token), (m) => m[1]).filter((name) => !builtins.has(name))),
    ];
    const values = s.prompt?.values ?? Object.fromEntries(names.map((name) => [name, ""]));
    if (names.length && (!s.prompt || names.some((name) => !values[name].trim()))) {
      if (s.prompt) s.error = "Fill in every value before copying.";
      s.prompt = { item, values };
      return;
    }
    text = text.replace(token, (_, name) => builtins.get(name) ?? values[name]);
  }
  await ctx.copyText(text);
  if (ctx.preferences.hide_after_copy !== "false") await ctx.closeLauncher();
  else {
    s.prompt = undefined;
    await ctx.showToast("Copied");
  }
}
async function save(s: State, item: Snippet, ctx: CommandContext) {
  await ctx.storage.setJson(item.id, item);
  s.items = [item, ...s.items.filter((x) => x.id !== item.id)];
}
const command = defineCommand<State>({
  async init(ctx) {
    const keys = await ctx.storage.list();
    const items = (
      await Promise.all(
        keys.filter((k) => k.startsWith("snippet-")).map((k) => ctx.storage.getJson<Snippet>(k)),
      )
    ).filter((x): x is Snippet => x?.version === 1);
    const s: State = { items, query: ctx.commandId === "list" ? (ctx.argument ?? "") : "", filter: "all" };
    if (!keys.includes("started-v1")) {
      if (!items.length) {
        await save(
          s,
          {
            ...blank("Meeting follow-up"),
            body: "Hi {name},\n\nThanks for meeting on {date}. Here are the next steps we discussed.",
            category: "Work",
            format: "Template",
          },
          ctx,
        );
        await save(
          s,
          { ...blank("Signature"), body: "Best regards,\nAlex", category: "Work", tags: "email" },
          ctx,
        );
      }
      await ctx.storage.set("started-v1", "1");
    }
    if (ctx.commandId === "new") edit(s, blank(ctx.argument ?? "", ctx.preferences.default_format));
    return s;
  },
  render(s, ctx) {
    if (s.prompt)
      return {
        kind: "form",
        title: s.prompt.item.title,
        submitLabel: "Copy Snippet",
        submitActionId: "copy",
        notice: s.error || "Fill in the template, then copy the finished text.",
        fields: Object.entries(s.prompt.values).map(([id, value]) => ({
          kind: "text",
          id,
          label: id.replaceAll("_", " ").replace(/^./, c => c.toUpperCase()),
          placeholder: "Value for {" + id + "}",
          value,
          required: true,
        })),
      };
    if (s.full) return detail(s.full);
    const d = s.draft;
    if (d)
      return {
        kind: "form",
        editor: true,
        layout: ctx.capabilities.includes("composer") ? "composer" : undefined,
        dirty: s.original !== JSON.stringify(d),
        title: s.items.some((x) => x.id === d.id) ? "Edit Snippet" : "New Snippet",
        submitActionId: "save",
        submitLabel: "Save Snippet",
        notice:
          s.error ||
          (d.format === "Template" ? "Use {date}, {time}, {datetime} or a prompt like {name}." : undefined),
        fields: [
          {
            kind: "text", id: "title", label: "Title", placeholder: "Snippet title",
            value: d.title, autoFocus: !d.title.trim(), required: true, maxLength: 150,
          },
          {
            kind: "textarea", id: "body", label: "Content", value: d.body, rows: 5,
            placeholder: d.format === "Code" ? "Paste your code…" : d.format === "Template" ? "Hi {name}, …" : "Text to copy…",
          },
          {
            kind: "select",
            id: "format",
            label: "Format",
            style: "segmented",
            value: d.format,
            options: ["Text", "Code", "Template"].map((value) => ({ label: value, value })),
          },
          ...(d.format === "Code"
            ? [
                {
                  kind: "text" as const,
                  id: "language",
                  label: "Language",
                  placeholder: "e.g. javascript",
                  suggestions: ["javascript", "typescript", "python", "rust", "go", "bash", "json", "sql", "css", "xml", "yaml"],
                  value: d.language,
                },
              ]
            : []),
          { kind: "text", id: "category", label: "Category", placeholder: "e.g. Work", value: d.category },
          { kind: "text", id: "tags", label: "Tags", placeholder: "email, work", value: d.tags },
        ],
      };
    const filter = libraryFilter(
      s.filter,
      "All Snippets",
      [...new Set(s.items.map((x) => x.category).filter(Boolean))].sort(),
    );
    const matches = s.items.filter(
      (x) =>
        (filter.value === "all" ||
          (filter.value === "pinned" ? x.pinned : filter.value === "group:" + x.category)) &&
        matchesQuery(s.query, x.title, x.category, x.tags, x.body, x.language),
    );
    const selected = matches.find((x) => x.id === s.selected);
    return {
      kind: "list",
      title: "Snippets",
      searchPlaceholder: "Search snippets, tags or content…",
      searchValue: s.query,
      filter,
      split: ctx.preferences.side_preview !== "false",
      preview: ctx.preferences.side_preview !== "false" && selected ? { itemId: selected.id, detail: detail(selected) } : undefined,
      actions: [create],
      primaryAction: create,
      emptyState: {
        title: s.items.length ? "No matching snippets" : "Save your first snippet",
        action: create,
      },
      sections: [true, false]
        .map((pinned) => ({
          id: String(pinned),
          title: pinned ? "Pinned" : "Snippets",
          items: matches
            .filter((x) => x.pinned === pinned)
            .map((x) => ({
              id: x.id,
              title: x.title,
              subtitle: x.category,
              leading: {
                kind: "icon" as const,
                icon: pinned ? "star" : x.format === "Code" ? "code" : "file",
              },
              actions: [
                copy,
                { id: "snippet.edit", label: "Edit Snippet", keybinding: shortcuts.edit },
                { id: "view", label: "View Snippet" },
                { id: "duplicate", label: "Duplicate", keybinding: shortcuts.duplicate },
                { id: "pin", label: pinned ? "Unpin" : "Pin" },
                {
                  id: "delete",
                  keybinding: shortcuts.delete,
                  label: "Delete Snippet",
                  style: "destructive" as const,
                  group: 2,
                  confirmation: { title: "Delete snippet?", description: x.title, confirmLabel: "Delete" },
                },
              ],
            })),
        }))
        .filter((section) => section.items.length),
    };
  },
  async onEvent(e, s, ctx) {
    s.error = undefined;
    if (e.type === "pop") {
      if (s.prompt) s.prompt = undefined;
      else if (s.full) s.full = undefined;
      else if (s.draft && ctx.commandId !== "new") s.draft = undefined;
      else await ctx.popToRoot();
    } else if (e.type === "selection_change") s.selected = e.itemId;
    else if (e.type === "filter_change") s.filter = e.value;
    else if (e.type === "search_change") s.query = e.value;
    else if (e.type === "form_change") {
      if (s.prompt) s.prompt.values[e.fieldId] = e.value;
      else if (s.draft) s.draft = { ...s.draft, [e.fieldId]: e.value };
    } else if (e.type === "form_submit") {
      if (s.prompt) return copySnippet(s.prompt.item, s, ctx);
      const d = s.draft;
      if (!d) return;
      if (!d.title.trim() || !d.body.trim()) {
        s.error = "Enter a title and content.";
        return;
      }
      await save(s, { ...d, title: d.title.trim(), category: d.category.trim() }, ctx);
      s.draft = undefined;
      s.query = "";
      s.filter = "all";
      if (ctx.commandId === "new") await ctx.popToRoot();
    } else if (e.type === "action") {
      if (e.actionId === create.id) return edit(s, blank(s.query, ctx.preferences.default_format));
      const x = s.full ?? s.items.find((x) => x.id === e.itemId);
      if (!x) return;
      switch (e.actionId) {
        case "copy":
          return copySnippet(x, s, ctx);
        case "snippet.edit":
          return edit(s, { ...x });
        case "view":
          s.full = x;
          break;
        case "duplicate":
          return edit(s, { ...x, id: blank().id, title: x.title + " copy", pinned: false });
        case "pin":
          return save(s, { ...x, pinned: !x.pinned }, ctx);
        case "delete":
          if (e.confirmed) {
            await ctx.storage.remove(x.id);
            s.items = s.items.filter((item) => item.id !== x.id);
          }
          break;
      }
    }
  },
});
definePlugin({ preferredHeight: 560, commands: { list: command, new: command } });
