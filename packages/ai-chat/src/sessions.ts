import type { CommandContext } from "@x21labs/beam-plugin-sdk";
import type { ChatTransport, UIMessage } from "ai";
import { Conversation } from "./chat.ts";

type Session = {
  id: string;
  title: string;
  state: "open" | "closed" | "archived";
  updatedAt: number;
};
type QuickChat = { item: Session; messages: UIMessage[] };
type Index = { activeId: string; items: Session[] };

const actions = {
  select: { id: "select", label: "Open chat" },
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
  private quickWrites = 0;
  activeId = "";
  saveError?: string;

  private constructor(ctx: CommandContext, transport: ChatTransport<UIMessage>) {
    this.storage = ctx.storage;
    this.render = ctx.rerender;
    this.transport = transport;
  }

  static async load(ctx: CommandContext, transport: ChatTransport<UIMessage>, fresh = false) {
    const sessions = new Sessions(ctx, transport);
    sessions.quick = ctx.presentation === "inline" && ctx.capabilities.includes("chatPanel");
    const { endpoint, model } = ctx.preferences;
    const profile = ctx.preferences["network.profileId"];
    // Earlier hosts cannot distinguish profiles pointing to the same URL.
    if (ctx.capabilities.includes("chatSessions") && profile) {
      try {
        await sessions.restoreIndex([profile, endpoint, model], fresh);
      } catch {
        // A failed read must never replace saved history or retain the previous profile.
        sessions.key = "";
        sessions.items = [];
        sessions.saveError = "Could not load chat history. Reopen AI Chat before starting a saved conversation.";
      }
    }
    if (!sessions.activeId) sessions.create();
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

  get view() {
    if (!this.key || this.quick) return undefined;
    return {
      ...actions,
      activeId: this.activeId,
      items: this.items.map(item => ({ ...item, busy: this.conversations.get(item.id)?.busy })),
    };
  }

  transfer() {
    if (this.current.busy) throw new Error("Finish or stop the reply before opening the chat window.");
    if (this.quickWrites) throw new Error("Chat is still saving. Try again.");
    if (!this.key || this.saveError) throw new Error(this.saveError ?? "Chat history is unavailable.");
    return { scope: this.key, id: this.activeId, empty: !this.current.messages.length };
  }

  async openPanel(snapshot?: unknown) {
    const incoming = snapshot as { scope: string; id?: string; empty?: boolean } | undefined;
    if (!incoming && !this.key) return;
    if (incoming && (!this.key || incoming.scope !== this.key)) throw new Error("The connection changed. Reopen AI Chat.");
    const prefix = this.key + ":quick:";
    await this.pending;
    const pending = (await this.storage.list()).filter(key => key.startsWith(prefix));
    const imported: string[] = [];
    for (const key of pending) {
      const record = await this.storage.getJson<QuickChat>(key);
      if (!record || key !== prefix + record.item.id) continue;
      const { item, messages } = record;
      const existing = this.items.find(other => other.id === item.id);
      // A previous history import may predate the launcher's final exchange.
      if (existing && (existing.updatedAt > item.updatedAt || this.conversations.get(item.id)?.busy)) {
        if (incoming?.id === item.id) throw new Error("This chat changed in the window. Finish there before transferring.");
        continue;
      }
      await this.storage.set(this.key + ":" + item.id, JSON.stringify(messages));
      if (existing) {
        existing.updatedAt = item.updatedAt;
        const chat = this.conversations.get(item.id);
        if (chat) chat.messages.splice(0, chat.messages.length, ...messages);
      } else {
        this.items.push({ ...item, state: "closed" });
      }
      imported.push(key);
    }
    if (incoming?.id && incoming.empty) {
      // Keep the launcher session ID so the host can restore an unsent draft.
      const item: Session = { id: incoming.id, title: "New chat", state: "open", updatedAt: 0 };
      this.items.push(item);
      this.conversation(item);
      this.activeId = item.id;
    } else if (incoming?.id) {
      const selected = this.items.find(item => item.id === incoming.id);
      if (!selected) throw new Error("Chat is still saving. Try again.");
      await this.activate(selected);
    }
    if (imported.length || incoming?.id) {
      await this.save();
      if (this.saveError) throw new Error(this.saveError);
      for (const key of imported) await this.storage.remove(key);
    }
  }

  // Serialize writes, including deletion, so late stream updates cannot resurrect a chat.
  private save(item?: Session, remove?: string) {
    if (!this.key) return this.pending;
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
      if (remove) await this.storage.remove(this.key + ":quick:" + remove);
      await this.storage.set(this.key, index);
      if (remove) await this.storage.remove(this.key + ":" + remove);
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
    this.conversations.set(item.id, chat);
    return chat;
  }

  private create() {
    const blank = this.items.find(item => !item.updatedAt);
    if (blank) { this.activeId = blank.id; return; }
    const item: Session = { id: crypto.randomUUID(), title: "New chat", state: "open", updatedAt: 0 };
    this.items.push(item);
    this.conversation(item);
    this.activeId = item.id;
  }

  private async activate(item: Session) {
    if (!this.conversations.has(item.id)) {
      const messages = await this.storage.getJson<UIMessage[]>(this.key + ":" + item.id);
      if (!messages) throw new Error("Could not load the saved conversation.");
      this.conversation(item).messages.push(...messages);
    }
    item.state = "open";
    this.activeId = item.id;
  }

  send(value: string) {
    if (!value.trim() || this.current.busy) return;
    const item = this.items.find(item => item.id === this.activeId)!;
    if (!item.updatedAt) item.title = Array.from(value.trim().replace(/\s+/g, " ")).slice(0, 64).join("");
    item.updatedAt = Date.now();
    void this.current.send(value);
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
    await this.pending;
  }

  async action(action: string, id?: string, confirmed?: boolean) {
    if (action === "new") { this.create(); return; }
    if (action === "stop") {
      this.stop(this.items.find(item => item.id === this.activeId)!);
      return;
    }
    const item = this.items.find(item => item.id === id);
    if (!item) return;
    if (action === "select" || action === "restore") {
      await this.activate(item);
      return this.save();
    }
    if (action !== "close" && action !== "archive" && !(action === "delete" && confirmed)) return;
    this.stop(item);
    const remove = action === "delete";
    if (remove || !item.updatedAt) this.items = this.items.filter(other => other !== item);
    else item.state = action === "archive" ? "archived" : "closed";
    this.conversations.delete(item.id);
    if (item.id === this.activeId) {
      const next = this.items.filter(other => other.state === "open").at(-1);
      if (next) await this.activate(next);
      else this.create();
    }
    await this.save(undefined, remove ? item.id : undefined);
  }
}
