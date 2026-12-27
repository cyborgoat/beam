import type { ListFilter } from "./schema.js";

export interface NoteItem {
  id: string;
  path: string;
  modified: number;
  revision?: string | null;
  tags?: string[];
  metadataError?: string | null;
  problem: string | null;
}

export interface NoteResults {
  notebook: string;
  items: NoteItem[];
  folders: string[];
  tags?: string[];
  watching: boolean;
  warning: boolean;
}

export interface NoteDocument {
  body: string;
  revision: string;
}

export interface MarkdownDocument extends NoteDocument {
  header: string;
  tags: string[];
}

export interface MarkdownInput {
  notebook: string;
  folder: string;
  title: string;
  body: string;
  tags: string[];
}

export function parseTags(value: string) {
  const seen = new Set<string>();
  return value.split(",").map(tag => tag.trim().replace(/^#+/, "").trim()).filter(tag => {
    const key = tag.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function notesApi(choose: () => Promise<boolean>, send: (request: string) => Promise<string>) {
  async function request<T>(data: { kind: string; [key: string]: unknown }): Promise<T> {
    return JSON.parse(await send(JSON.stringify(data)));
  }
  async function action(data: { kind: string; [key: string]: unknown }): Promise<void> {
    await send(JSON.stringify(data));
  }
  return {
    choose,
    search: (query = "", refresh = false) => request<NoteResults | null>({ kind: "search", query, refresh }),
    readDocument: (id: string) => request<MarkdownDocument>({ kind: "read_document", id }),
    createFolder: (notebook: string, parent: string, name: string) =>
      request<string>({ kind: "create_folder", notebook, parent, name }),
    createDocument: (input: MarkdownInput, header = "") =>
      request<string>({ ...input, kind: "create_document", header }),
    moveDocument: (notebook: string, id: string, revision: string, folder: string) =>
      request<string>({ kind: "move_document", notebook, id, revision, folder }),
    updateDocument: (id: string, revision: string, input: MarkdownInput) =>
      request<string>({ ...input, kind: "update_document", id, revision }),
    read: (id: string) => request<NoteDocument>({ kind: "read", id }),
    create: (notebook: string, folder: string, title: string, body: string) =>
      request<string>({ kind: "create", notebook, folder, title, body }),
    save: (id: string, revision: string, body: string) => action({ kind: "save", id, revision, body }),
    rename: (id: string, revision: string, title: string) =>
      request<string>({ kind: "rename", id, revision, title }),
    trash: (id: string, revision: string) => action({ kind: "trash", id, revision }),
    open: (id: string, reveal = false) => action({ kind: "open", id, reveal }),
  };
}

export function libraryFilter(value: string, all: string, groups: string[]): ListFilter {
  const options = [
    { value: "all", label: all },
    { value: "pinned", label: "Pinned" },
    ...groups.map((name) => ({ value: "group:" + name, label: name })),
  ];
  const selected = options.find((option) => option.value === value) ?? options[0];
  return { id: "library", ...selected, searchable: true, groups: [{ options }] };
}

export function matchesQuery(query: string, ...fields: string[]) {
  const haystack = fields.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((term) => haystack.includes(term));
}
