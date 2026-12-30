import type { ChatContext, CommandContext } from "@x21labs/beam-plugin-sdk";
import type { ChatTransport, UIMessage } from "ai";
import { restoreMessages } from "./privacy.ts";
import { connect } from "./agent.ts";
import { type ThinkingStage, Conversation, contextOf, textOf } from "./chat.ts";

type Session = {
  id: string;
  title: string;
  state: "open" | "closed" | "archived";
  updatedAt: number;
  revision?: number;
  lastActiveAt?: number;
  pinned?: boolean;
  pinChangedAt?: number;
  webSearch?: boolean;
  searchChangedAt?: number;
  archivedAt?: number;
  archiveOrigin?: "manual" | "auto";
  stateChangedAt?: number;
};
type QuickChat = { item: Session; messages: UIMessage[] };
type Index = { activeId: string; items: Session[] };

// A streamed checkpoint and the final reply can share a timestamp.
const newer = (a: Session, b: Session) => a.updatedAt > b.updatedAt ||
  (a.updatedAt === b.updatedAt && (a.revision ?? 0) > (b.revision ?? 0));

const actions = {
  select: { id: "select", label: "Open chat" },
  rename: { id: "rename", label: "Rename chat" },
  close: { id: "close", label: "Close tab" },
  archive: { id: "archive", label: "Archive chat" },
  restore: { id: "restore", label: "Restore chat" },
  delete: { id: "delete", label: "Delete chat", style: "destructive" as const, confirmation: {
    title: "Delete this chat?", description: "This permanently removes the saved conversation from Beam.", confirmLabel: "Delete",
  } },
};

export class Sessions {
  private items: Session[] = [];
  private conversations = new Map<string, Conversation>();
  private pending = Promise.resolve();
  private storage: CommandContext["storage"];
  private render: () => void;
  private transport: ChatTransport<UIMessage>;
  private key = "";
  private quick = false;
  private reader = false;
  private quickWrites = 0;
  private changes?: BroadcastChannel;
  activeId = "";
  saveError?: string;

  private constructor(ctx: CommandContext, transport: ChatTransport<UIMessage>) {
    this.storage = ctx.storage;
    this.render = ctx.rerender;
    this.transport = transport;
  }

  static async load(ctx: CommandContext, transport: ChatTransport<UIMessage>, fresh = false) {
    const sessions = new Sessions(ctx, transport);
    sessions.reader = ctx.capabilities.includes("agent");
    sessions.quick = ctx.presentation === "inline" && ctx.capabilities.includes("chatPanel");
    const { endpoint, model } = ctx.preferences;
    const profile = ctx.preferences["network.profileId"];
    if (profile) {
      try {
        await sessions.restoreIndex([profile, endpoint, model], fresh);
      } catch {
        // A failed read must never replace saved history or retain the previous profile.
        sessions.key = "";
        sessions.items = [];
        sessions.saveError = "Could not load chat history. Reopen Beam AI before starting a saved conversation.";
      }
    }
    if (!sessions.activeId) sessions.create();
    if (sessions.key && typeof self !== "undefined" && typeof BroadcastChannel !== "undefined") {
      // Send only invalidations. Always read the actual change from our profile's storage.
      sessions.changes = new BroadcastChannel(sessions.key);
      sessions.changes.onmessage = ({ data }) => {
        if (typeof data !== "string") return;
        void sessions.syncItems([data]).catch(() => {
          sessions.saveError = "Could not refresh chat history.";
          sessions.render();
        });
      };
    }
    return sessions;
  }

  private async restoreIndex(connection: string[], fresh: boolean) {
    const scope = JSON.stringify(connection);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope));
    this.key = "chats:" + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
    // The panel owns the history index. A simultaneous launcher chat writes
    // only its own conversation, so it cannot overwrite open tabs or archives.
    if (this.quick) return;
    const index = await this.storage.getJson<Index>(this.key);
    if (index) {
      this.items = index.items;
      const open = index.items.filter(item => item.state === "open");
      const active = open.find(item => item.id === index.activeId) ?? open.at(-1);
      if (active && !fresh) await this.activate(active);
    }
  }

  get current() {
    return this.conversations.get(this.activeId)!;
  }

  private get moveOnSend() {
    if (!this.quick) return false;
    let prompts = 0;
    for (const message of this.current.messages) {
      if (message.role === "user" && !contextOf(message)?.followedLink && ++prompts >= 2)
        return true;
      if (message.role === "assistant" && message.parts.some(part => part.type === "dynamic-tool" &&
          part.state === "output-available" && (part.output as { changedData?: boolean })?.changedData === true))
        return true;
    }
    return false;
  }

  flush() { return this.pending; }

  get view() {
    if (!this.key) return undefined;
    return {
      ...actions,
      historyScope: this.key,
      moveOnSend: this.moveOnSend,
      activeId: this.activeId,
      items: this.items.map(item => ({ ...item, busy: this.conversations.get(item.id)?.busy })),
    };
  }

  transfer() {
    if (this.current.busy) throw new Error("Finish or stop the reply before opening the chat window.");
    if (this.quickWrites) throw new Error("Chat is still saving. Try again.");
    if (!this.key || this.saveError) throw new Error(this.saveError ?? "Chat history is unavailable.");
    // The direct window handoff is transient. Keep it well below the host's
    // payload limit even for long chats with many provider summaries.
    const thinking: [string, ThinkingStage[]][] = [];
    let remaining = 512 * 1024;
    for (const entry of [...this.current.thinking].reverse()) {
      remaining -= new TextEncoder().encode(JSON.stringify(entry)).length;
      if (remaining < 0) break;
      thinking.push(entry);
    }
    thinking.reverse();
    return { scope: this.key, id: this.activeId, empty: !this.current.messages.length,
      ...(this.items.find(item => item.id === this.activeId)?.webSearch && { webSearch: true }),
      ...(thinking.length && { thinking }) };
  }

  // Browsing history never changes the full window's active tab.
  private async refreshHistory() {
    if (!this.key) return;
    await this.pending;
    const prefix = this.key + ":quick:";
    const keys = (await this.storage.list()).filter(key => key.startsWith(prefix));
    const saved = new Map<string, Session>();
    for (const key of keys) {
      const record = await this.storage.getJson<QuickChat>(key);
      if (record && key === prefix + record.item.id) saved.set(record.item.id, record.item);
    }
    const index = await this.storage.getJson<Index>(this.key);
    for (const item of index?.items ?? []) {
      const quick = saved.get(item.id);
      if (!quick || !newer(quick, item)) saved.set(item.id, item);
    }
    const local = this.items.filter(item => this.conversations.has(item.id));
    for (const item of local) saved.delete(item.id);
    this.items = [...local, ...saved.values()];
  }

  async openPanel(snapshot?: unknown) {
    const incoming = snapshot as { scope: string; id?: string; empty?: boolean; webSearch?: boolean; thinking?: [string, ThinkingStage[] | string][] } | undefined;
    if (!incoming && !this.key) return;
    if (incoming && (!this.key || incoming.scope !== this.key)) throw new Error("The connection changed. Reopen Beam AI.");
    const prefix = this.key + ":quick:";
    await this.pending;
    if (incoming?.id && this.conversations.get(incoming.id)?.busy)
      throw new Error("Finish the reply in the window before transferring.");
    const pending = (await this.storage.list()).filter(key => key.startsWith(prefix));
    const imported: string[] = [];
    for (const key of pending) {
      const record = await this.storage.getJson<QuickChat>(key);
      if (!record || key !== prefix + record.item.id) continue;
      const { item } = record;
      const messages = restoreMessages(record.messages);
      const existing = this.items.find(other => other.id === item.id);
      // A previous history import may predate the launcher's final exchange.
      if (existing && (newer(existing, item) || this.conversations.get(item.id)?.busy)) {
        if (incoming?.id === item.id) throw new Error("This chat changed in the window. Finish there before transferring.");
        continue;
      }
      await this.storage.set(this.key + ":" + item.id, JSON.stringify(messages));
      if (existing) {
        existing.updatedAt = item.updatedAt;
        existing.revision = item.revision;
        existing.lastActiveAt = Math.max(item.lastActiveAt ?? 0, existing.lastActiveAt ?? 0, item.updatedAt);
        if ((item.pinChangedAt ?? 0) > (existing.pinChangedAt ?? 0)) {
          existing.pinned = item.pinned;
          existing.pinChangedAt = item.pinChangedAt;
        }
        if ((item.searchChangedAt ?? 0) > (existing.searchChangedAt ?? 0)) {
          existing.webSearch = item.webSearch;
          existing.searchChangedAt = item.searchChangedAt;
        }
        const chat = this.conversations.get(item.id);
        if (chat) {
          chat.thinking.clear();
          chat.messages.splice(0, chat.messages.length, ...messages);
        }
      } else {
        this.items.push({ ...item, state: item.state === "archived" ? "archived" : "closed" });
      }
      imported.push(key);
    }
    if (incoming?.id && incoming.empty) {
      // Keep the launcher session ID so the host can restore an unsent draft.
      const item: Session = { id: incoming.id, title: "New chat", state: "open", updatedAt: 0 };
      if (incoming.webSearch) item.webSearch = true;
      this.items.push(item);
      this.conversation(item);
      this.activeId = item.id;
    } else if (incoming?.id) {
      const selected = this.items.find(item => item.id === incoming.id);
      if (!selected) throw new Error("Chat is still saving. Try again.");
      await this.activate(selected);
      for (const [id, text] of incoming.thinking ?? []) {
        const stages = typeof text === "string" ? [{ after: 0, text }] : text;
        if (Array.isArray(stages) && stages.every(s => typeof s?.text === "string" && Number.isSafeInteger(s.after) && s.after >= 0)
            && this.current.messages.some(m => m.id === id && m.role === "assistant"))
          this.current.thinking.set(id, stages);
      }
    }
    if (imported.length || incoming?.id) {
      await this.save();
      if (this.saveError) throw new Error(this.saveError);
      for (const key of imported) await this.storage.remove(key);
    }
  }

  // Serialize writes, including deletion, so late stream updates cannot resurrect a chat.
  private save(item?: Session) {
    if (!this.key) return this.pending;
    if (item) item.revision = (item.revision ?? 0) + 1;
    if (this.quick) {
      if (!item) return this.pending;
      const data = JSON.stringify({ item, messages: this.conversations.get(item.id)!.messages });
      this.quickWrites++;
      const write = this.pending.then(() => this.storage.set(this.key + ":quick:" + item.id, data));
      this.pending = write.then(() => {
        if (this.saveError) {
          this.saveError = undefined;
          this.render();
        }
      }, () => {
        this.saveError = "Could not save this quick chat.";
        this.render();
      }).finally(() => {
        this.quickWrites--;
      });
      return this.pending;
    }
    const index = JSON.stringify({ activeId: this.activeId, items: this.items.filter(i => i.updatedAt) });
    const messages = item && JSON.stringify(this.conversations.get(item.id)!.messages);
    this.pending = this.pending.then(async () => {
      if (item && messages) await this.storage.set(this.key + ":" + item.id, messages);
      await this.storage.set(this.key, index);
      if (this.saveError) {
        this.saveError = undefined;
        this.render();
      }
    }).catch(() => {
      this.saveError = "Could not save changes to chat history. Copy important messages before closing.";
      this.render();
    });
    return this.pending;
  }

  private conversation(item: Session) {
    let lastWrite = Date.now();
    const chat = new Conversation(this.transport, () => {
      if (!chat.busy || Date.now() - lastWrite >= 2000) {
        lastWrite = Date.now();
        void this.save(item);
      }
      this.render();
    }, item.id);
    if (this.reader) chat.approveSummary = async signal => {
      const channel = connect(item.id, signal);
      try { return await channel.approveSummary(); }
      finally { channel.close(); }
    };
    if (this.reader && this.key) chat.readPages = async (urls, signal, follow) => {
      const channel = connect(item.id, signal);
      try { return await channel.pages(urls, this.key, follow); }
      finally { channel.close(); }
    };
    this.conversations.set(item.id, chat);
    return chat;
  }

  private create(fresh = false) {
    const blank = !fresh && this.items.find(item => !item.updatedAt && !this.conversations.get(item.id)?.messages.length);
    if (blank) { this.activeId = blank.id; return; }
    const item: Session = { id: crypto.randomUUID(), title: "New chat", state: "open", updatedAt: 0 };
    this.items.push(item);
    this.conversation(item);
    this.activeId = item.id;
  }

  private async activate(item: Session) {
    if (!this.conversations.has(item.id)) {
      const quick = await this.storage.getJson<QuickChat>(this.key + ":quick:" + item.id);
      const messages = quick && quick.item.id === item.id && !newer(item, quick.item)
        ? quick.messages : await this.storage.getJson<UIMessage[]>(this.key + ":" + item.id);
      if (!messages) throw new Error("Could not load the saved conversation.");
      this.conversation(item).messages.push(...restoreMessages(messages));
    }
    item.state = "open";
    this.activeId = item.id;
  }

  send(value: string, context?: ChatContext, selectedLink?: string, id = this.activeId) {
    const chat = this.conversations.get(id);
    const item = this.items.find(item => item.id === id);
    if (!chat || !item || (!value.trim() && !context?.images?.length) || chat.busy) return;
    if (!item.updatedAt) item.title = Array.from((value.trim() || context?.images?.[0]?.name || "Image").replace(/\s+/g, " ")).slice(0, 64).join("");
    item.lastActiveAt = item.updatedAt = Date.now();
    if (item.webSearch && !item.searchChangedAt) item.searchChangedAt = item.updatedAt;
    void chat.send(value, context, false, selectedLink);
    void this.save(item);
  }

  private stop(item: Session) {
    const chat = this.conversations.get(item.id);
    if (chat?.busy) {
      chat.stop();
      void this.save(item);
    }
  }

  async finish() {
    for (const item of this.items) this.stop(item);
    for (const chat of this.conversations.values()) chat.thinking.clear();
    await this.pending;
  }

  dispose() {
    this.changes?.close();
    this.changes = undefined;
  }

  private async dismiss(item: Session, state?: "closed" | "archived") {
    this.conversations.get(item.id)?.stop();
    this.conversations.delete(item.id);
    if (state && item.updatedAt) item.state = state;
    else this.items = this.items.filter(other => other !== item);
    if (item.id !== this.activeId) return;
    const next = this.items.filter(other => other.state === "open" &&
      (!this.quick || this.conversations.has(other.id))).at(-1);
    if (next) await this.activate(next);
    else this.create();
  }

  private async syncItems(ids: string[]) {
    await this.pending;
    const changed = new Set(ids);
    const index = await this.storage.getJson<Index>(this.key);
    const saved = new Map(index?.items.map(item => [item.id, item]));
    for (const id of changed) {
      const quick = await this.storage.getJson<QuickChat>(this.key + ":quick:" + id);
      const indexed = saved.get(id);
      if (quick?.item.id === id && (!indexed || newer(quick.item, indexed)))
        saved.set(id, quick.item);
      const row = saved.get(id);
      if (row && !this.items.some(item => item.id === id))
        this.items.push({ ...row, state: row.state === "archived" ? "archived" : "closed" });
    }
    // Dismiss background tabs first so a deleted chat is never selected as a fallback.
    const affected = this.items.filter(item => item.updatedAt && changed.has(item.id))
      .sort((a, b) => Number(a.id === this.activeId) - Number(b.id === this.activeId));
    for (const item of affected) {
      const row = saved.get(item.id);
      if (!row) { await this.dismiss(item); continue; }
      const chat = this.conversations.get(item.id);
      if (chat?.busy || newer(item, row)) continue;
      if (newer(row, item)) {
        if (chat) {
          const quick = await this.storage.getJson<QuickChat>(this.key + ":quick:" + item.id);
          const messages = quick && !newer(row, quick.item) ? quick.messages
            : await this.storage.getJson<UIMessage[]>(this.key + ":" + item.id);
          if (!messages || chat.busy || !newer(row, item)) continue;
          chat.messages.splice(0, chat.messages.length, ...restoreMessages(messages));
          chat.thinking.clear();
          chat.retryId = undefined;
          chat.error = undefined;
        }
        item.updatedAt = row.updatedAt;
        item.revision = row.revision;
      }
      item.title = row.title;
      item.pinned = row.pinned;
      item.pinChangedAt = row.pinChangedAt;
      item.webSearch = row.webSearch;
      item.searchChangedAt = row.searchChangedAt;
      item.lastActiveAt = Math.max(item.lastActiveAt ?? 0, row.lastActiveAt ?? row.updatedAt);
      item.archivedAt = row.archivedAt;
      item.archiveOrigin = row.archiveOrigin;
      item.stateChangedAt = row.stateChangedAt;
      if (row.state === "archived") await this.dismiss(item, "archived");
      else if (item.state === "archived") item.state = "closed";
    }
    this.render();
  }

  // Inline chat can see chats from other windows. Patch just the requested row
  // and its pending quick copy, keeping unrelated tabs and their focus intact.
  private async editHistory(item: Session, operation: "rename" | "archive" | "restore" | "delete" | "pin" | "unpin" | "read" | "search", title?: string, search?: boolean) {
    const id = item.id;
    if (operation === "archive" || operation === "delete") this.stop(item);
    await this.pending;
    const quickKey = this.key + ":quick:" + id;
    const index = await this.storage.getJson<Index>(this.key);
    const saved = index?.items.find(other => other.id === id);
    const quick = await this.storage.getJson<QuickChat>(quickKey);
    if (!saved && !quick && operation !== "delete") throw Error("This conversation is no longer available.");
    const now = Date.now();
    const update = (row: Session) => {
      if (operation === "rename" && title) row.title = title;
      if (operation === "search") {
        row.webSearch = search;
        row.searchChangedAt = now;
      }
      if (operation === "read" || operation === "restore") row.lastActiveAt = now;
      if (operation === "pin" || operation === "unpin") {
        row.pinned = operation === "pin";
        row.pinChangedAt = now;
      }
      if (operation === "archive") {
        row.state = "archived";
        row.archivedAt = row.stateChangedAt = now;
        row.archiveOrigin = "manual";
      }
      if (operation === "restore") {
        row.state = this.quick ? "closed" : "open";
        row.stateChangedAt = now;
        delete row.archivedAt;
        delete row.archiveOrigin;
      }
    };
    if (operation === "delete") {
      await this.storage.remove(quickKey);
      if (index) index.items = index.items.filter(other => other.id !== id);
    } else {
      if (quick) {
        update(quick.item);
        await this.storage.set(quickKey, JSON.stringify(quick));
      }
      if (saved) update(saved);
    }
    if (index && saved) {
      if (!this.quick && operation === "restore") index.activeId = id;
      if (index.activeId === id && (operation === "archive" || operation === "delete")) {
        index.activeId = index.items.filter(other => other.state === "open").at(-1)?.id ?? "";
      }
      await this.storage.set(this.key, JSON.stringify(index));
    }
    if (operation === "delete") await this.storage.remove(this.key + ":" + id);
    this.changes?.postMessage(id);
    update(item);
    if (operation === "delete" || operation === "archive") {
      await this.dismiss(item, operation === "archive" ? "archived" : undefined);
    } else if (operation === "restore") await this.activate(item);
    this.saveError = undefined;
  }

  async action(action: string, id?: string, confirmed?: boolean, payload?: unknown) {
    if (action === "chat.search" && id === this.activeId && typeof payload === "boolean" && !this.current.busy) {
      const item = this.items.find(item => item.id === id)!;
      if (item.updatedAt) return this.editHistory(item, "search", undefined, payload);
      item.webSearch = payload;
      return;
    }
    if (action === "chat.draftReceived" && id === this.activeId) {
      this.current.branchDraft = undefined;
      return;
    }
    if (action === "chat.continue" && id && this.current.continuable === id) {
      const item = this.items.find(item => item.id === this.activeId)!;
      item.lastActiveAt = item.updatedAt = Date.now();
      void this.current.resume(id);
      return;
    }
    if ((action === "chat.retry" || action === "chat.resumeTask") && id) { void this.current.retry(id, action === "chat.resumeTask"); return; }
    if (action === "chat.branch" && !this.current.busy) {
      const messages = this.current.messages;
      const index = messages.findIndex(m => m.id === id && m.role === "user");
      if (index < 0) return;
      const source = messages[index];
      this.create(true);
      this.current.messages.push(...messages.slice(0, index));
      const { pages, followedLink, ...draft } = contextOf(source) ?? {};
      this.current.branchPages = pages;
      this.current.branchDraft = { text: textOf(source), ...draft };
      return;
    }
    if (action === "history.sync" && id === this.key && Array.isArray(payload)) {
      return this.syncItems(payload.filter((id): id is string => typeof id === "string"));
    }
    if (this.quick && action === "history") return this.refreshHistory();
    if (this.quick && action === "transferred") {
      // The full window now owns this chat. Don't keep a second writable copy.
      this.conversations.delete(this.activeId);
      this.items = this.items.filter(item => item.id !== this.activeId);
      this.create();
      return;
    }
    if (action === "new") {
      this.create(!!id);
      return;
    }
    if (action === "stop") {
      this.stop(this.items.find(item => item.id === this.activeId)!);
      return;
    }
    const item = this.items.find(item => item.id === id);
    if (!item) return;
    if (action === "select") {
      await this.activate(item);
      if (item.updatedAt) {
        if (this.quick) return this.editHistory(item, "read");
        item.lastActiveAt = Date.now();
      }
      return this.save();
    }
    if (!this.quick && action === "close") {
      this.stop(item);
      await this.dismiss(item, "closed");
      return this.save();
    }
    if (!item.updatedAt || !this.key) return;
    if (action === "pin" || action === "unpin") return this.editHistory(item, action);
    if (action === "rename") {
      const title = typeof payload === "string" ? payload.trim() : "";
      if (!title || title.length > 100 || title === item.title) return;
      return this.editHistory(item, action, title);
    }
    if (action === "archive" || action === "restore" || (action === "delete" && confirmed)) {
      return this.editHistory(item, action);
    }
  }
}
