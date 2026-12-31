import type { StorageApi } from "./runtime.js";

export interface WorkspaceChoice {
  id: string;
  name: string;
  active: boolean;
  available: boolean;
}

export interface WorkspaceItem {
  id: string;
  path: string;
  modified: number;
  sizeBytes: number;
  /** Every listed file can be moved by revision, even if its contents cannot be decoded.
   * Use the revision from readText/readBytes for content writes. */
  revision: string;
  tags?: string[];
  metadataError?: string | null;
  problem: string | null;
}

export interface WorkspaceListing {
  workspace: string;
  items: WorkspaceItem[];
  folders: string[];
  tags?: string[];
  watching: boolean;
  warning: boolean;
}

export interface TextDocument {
  body: string;
  revision: string;
}

export interface MarkdownDocument extends TextDocument {
  header: string;
  tags: string[];
}

export interface MarkdownInput {
  workspace: string;
  folder: string;
  title: string;
  body: string;
  tags: string[];
}

/** Check one filename component before submitting a workspace operation.
 * The native host still enforces these rules and detects filesystem errors. */
export function workspaceNameError(input: string, label = "name"): string | undefined {
  const name = input.trim();
  if (!name) return "Enter a " + label + ".";
  const invalid = name.match(/[\\/:*?"<>|]/)?.[0];
  if (invalid) {
    const replacement = name.replace(/[\\/:*?"<>|]+/g, "-");
    const hint = /[\\/]/.test(invalid) && replacement.length <= 50 ? " Try “" + replacement + "” instead." : "";
    return "A " + label + " cannot contain “" + invalid + "”." + hint;
  }
  if (/\p{Cc}/u.test(name)) return "A " + label + " cannot contain control characters.";
  if (name.startsWith(".")) return "A " + label + " cannot start with a dot.";
  if (name.endsWith(".")) return "A " + label + " cannot end with a dot.";
  const stem = name.split(".", 1)[0].trimEnd();
  if (/^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)$/i.test(stem)) return "“" + stem + "” is a reserved system name.";
}

export function workspaceFlagKey(id: string, flag: string) {
  if (!/^[a-z0-9_-]{1,64}$/i.test(id) || !/^[a-z][a-z0-9_-]{0,39}$/.test(flag)) throw Error("Invalid workspace flag");
  return "flag:" + id + ":" + flag;
}

function encode(data: Uint8Array | string) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  if (bytes.length > 8 * 1024 * 1024) throw Error("Workspace content exceeds 8 MiB.");
  let text = "";
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}

export function workspaceApi(
  choose: () => Promise<boolean>,
  send: (request: string, dialog?: boolean) => Promise<string>,
  storage: StorageApi,
  manage: (action: string) => Promise<string | null> = async () => { throw Error("Workspace switching unavailable."); },
) {
  async function request<T>(data: { kind: string; [key: string]: unknown }): Promise<T> {
    return JSON.parse(await send(JSON.stringify(data), data.kind === "rename_folder" || data.kind === "trash_folder"));
  }
  const search = (query = "", refresh = false) => request<WorkspaceListing | null>({ kind: "search", query, refresh });
  async function flagKey(id: string, flag: string) {
    const key = workspaceFlagKey(id, flag);
    if (!(await search())?.items.some(item => item.id === id)) throw Error("Workspace item unavailable.");
    return key;
  }
  async function readBytes(id: string) {
    const { content, revision } = await request<{ content: string; revision: string }>({ kind: "read_bytes", id });
    return { bytes: Uint8Array.from(atob(content), (c) => c.charCodeAt(0)), revision };
  }
  const write = (id: string, revision: string, data: string | Uint8Array) =>
    request<string>({ kind: "write_bytes", id, revision, content: encode(data) });
  return {
    choose,
    async choices(): Promise<WorkspaceChoice[]> {
      return JSON.parse(await manage("choices") ?? "[]");
    },
    async activate(id: string) { await manage("activate:" + id); },
    async hasLocation() { return (await manage("configured")) === "true"; },
    async create(name: string) { await manage("create:" + name); },
    async revealRoot(id: string) { await manage("reveal:" + id); },
    search,
    list: () => search(),
    async status() {
      return (await search())?.workspace ?? null;
    },
    readBytes,
    async readText(id: string) {
      const { bytes, revision } = await readBytes(id);
      return { body: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), revision };
    },
    writeText: (id: string, revision: string, text: string) => write(id, revision, text),
    writeBytes: (id: string, revision: string, data: Uint8Array) => write(id, revision, data),
    createFile: ({
      workspace,
      folder,
      name,
      content,
    }: {
      workspace: string;
      folder: string;
      name: string;
      content: string | Uint8Array;
    }) => request<string>({ kind: "create_file", workspace, folder, name, content: encode(content) }),
    createFolder: (workspace: string, parent: string, name: string) =>
      request<string>({ kind: "create_folder", workspace, parent, name }),
    revealFolder: (workspace: string, folder: string) =>
      request<void>({ kind: "reveal_folder", workspace, folder }),
    /** Returns the new path, or null if the native confirmation was cancelled. */
    renameFolder: (workspace: string, folder: string, name: string) =>
      request<string | null>({ kind: "rename_folder", workspace, folder, name }),
    /** Returns false on cancellation. Beam always confirms before trashing a subtree. */
    trashFolder: (workspace: string, folder: string) =>
      request<boolean>({ kind: "trash_folder", workspace, folder }),
    move: (id: string, revision: string, destination: { workspace: string; folder: string }) =>
      request<string>({
        kind: "move_document",
        id,
        revision,
        workspace: destination.workspace,
        folder: destination.folder,
      }),
    rename: (id: string, revision: string, title: string) => request<string>({ kind: "rename", id, revision, title }),
    trash: (id: string, revision: string) => request<void>({ kind: "trash", id, revision }),
    reveal: (id: string) => request<void>({ kind: "open", id, reveal: true }),
    markdown: {
      open: (id: string) => request<void>({ kind: "open", id, reveal: false }),
      read: (id: string) => request<MarkdownDocument>({ kind: "read_document", id }),
      create: (input: MarkdownInput, header = "") => request<string>({ ...input, kind: "create_document", header }),
      update: (id: string, revision: string, input: MarkdownInput) =>
        request<string>({ ...input, kind: "update_document", id, revision }),
    },
    flags: {
      async set(id: string, flag: string, on: boolean) {
        const key = await flagKey(id, flag);
        return on ? storage.set(key, "1") : storage.remove(key);
      },
      get: async (id: string, flag: string) => (await storage.get(await flagKey(id, flag))) !== null,
      async list(flag: string) {
        const items = (await search())?.items ?? [];
        const keys = new Set(await storage.list());
        return items.filter((item) => keys.has(workspaceFlagKey(item.id, flag))).map((item) => item.id);
      },
    },
  };
}
