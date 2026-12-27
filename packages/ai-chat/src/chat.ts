import { linkId, pageUrls, fitPages, pageReferences, type PageReader, type MessageContext } from "./pages.ts";
import type { ChatImage, ChatTextFile } from "@x21labs/beam-plugin-sdk";
import { imageBudget, imageBytes, textBytes } from "./images.ts";
import { readUIMessageStream, type ChatTransport, type UIMessage } from "ai";

export function textOf(message: UIMessage) {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n\n");
}

export function contextOf(message: UIMessage): MessageContext | undefined {
  return message.role === "user" ? message.metadata as MessageContext | undefined : undefined;
}

// Reserve room for tool definitions and the system prompt. The transport still
// checks the exact serialized size before each network request.
export function remainingBytes(messages: UIMessage[]) {
  const history = messages.map(m => {
    const context = contextOf(m);
    return { role: m.role, content: textOf(m) + (context?.pages?.length ? pageReferences(context.pages, m.id) : ""), files: context?.textFiles };
  });
  return Math.max(0, Math.min(960 * 1024 - textBytes(history), 2 * 1024 * 1024 - 4096 - textBytes(messages)));
}

export function remainingImageBytes(messages: UIMessage[]) {
  return Math.max(0, messages.reduce((left, m) => left - imageBytes(contextOf(m)?.images), imageBudget));
}

// The worker consumes the SDK stream directly. Never block Beam's event queue on a reply.
export class Conversation {
  readonly messages: UIMessage[] = [];
  // Only this live conversation owns provider thinking. The message list is
  // also used for autosaves, branching, and follow-up requests.
  readonly thinking = new Map<string, string>();
  // A text-only retry carries old tool results alongside the new stream.
  // Only parts received in this request can be active.
  liveParts: UIMessage["parts"] = [];
  private request?: AbortController;
  private reading = false;
  readPages?: PageReader;
  error?: string;
  textPreview?: ChatTextFile;
  imagePreview?: ChatImage;
  branchDraft?: MessageContext & { text: string };
  branchPages?: MessageContext["pages"];
  retryId?: string;

  constructor(transport: ChatTransport<UIMessage>, onChange: () => void, chatId = "chat") {
    this.chatId = chatId;
    this.transport = transport;
    this.onChange = onChange;
  }

  private readonly chatId: string;
  private readonly transport: ChatTransport<UIMessage>;
  private readonly onChange: () => void;

  get busy() {
    return !!this.request;
  }

  // A tool result finishes an action, but its follow-up model request can
  // still take seconds. Keep progress local to the active, cancellable turn.
  get progress() {
    if (!this.busy) return;
    if (this.reading) return "Reading pages…";
    const last = this.liveParts.at(-1);
    if (!last) return "Waiting for reply…";
    if (last.type === "reasoning" && last.state === "streaming") return "Thinking…";
    if (last.type === "text" && last.text) return "Writing response…";
    const running = this.liveParts.some(
      (part) => part.type === "dynamic-tool" &&
        (part.state === "input-streaming" || part.state === "input-available"),
    );
    return running ? "Running tools…" : "Preparing reply…";
  }

  stop() {
    if (this.request) this.retryId = this.messages.slice().reverse().find(m => m.role === "user")?.id;
    this.reading = false;
    this.request?.abort();
    this.request = undefined;
    this.liveParts = [];
  }

  retry(id: string) {
    if (this.busy || !id || id !== this.retryId) return;
    const user = this.messages.slice().reverse().find(m => m.role === "user");
    if (user?.id === id) return this.send(textOf(user), contextOf(user), true);
  }

  async send(value: string, context?: MessageContext, retry = false, selectedLink?: string) {
    // Mention offsets refer to the untrimmed composer text.
    const text = context?.mentions?.length ? value : value.trim();
    if ((!text.trim() && !context?.images?.length) || this.busy) return;
    if (!retry && imageBytes(context?.images) > remainingImageBytes(this.messages)) {
      this.error = "Image limit reached. Remove images or start a new chat.";
      this.onChange();
      return;
    }
    this.error = undefined;
    const request = (this.request = new AbortController());
    this.retryId = undefined;
    const previous = retry && this.messages.at(-1)?.role === "assistant" ? this.messages.pop() : undefined;
    const activity = previous?.parts.filter(p => p.type === "dynamic-tool") ?? [];
    // A URL in a saved item's title is not a user request to visit that page.
    let linkText = text;
    for (const { start, end } of [...(context?.mentions ?? [])].reverse()) {
      linkText = linkText.slice(0, start) + " " + linkText.slice(end);
    }
    const urls = selectedLink ? [selectedLink] : !retry && this.readPages ? pageUrls(linkText) : [];
    // An edited branch may have removed or replaced links.
    const saved = this.branchPages;
    this.branchPages = undefined;
    if (!retry) this.messages.push({ id: "user-" + this.messages.length, role: "user", ...(context && { metadata: context }), parts: [{ type: "text", text }] });
    const index = this.messages.length;
    const history = this.messages.slice();
    if (previous) this.messages.push(previous);
    try {
      if (urls.length && this.readPages) {
        this.reading = true;
        const pages = new Map(saved?.filter(p => !p.error).map(p => [p.url, p]));
        const missing = urls.filter(url => !pages.has(url));
        if (missing.length) {
          for (const result of await this.readPages(missing, request.signal, !!selectedLink))
            pages.set(result.url, selectedLink ? { ...result, followed: true } : result);
        }
        if (request.signal.aborted) return;
        const snapshots = fitPages(urls.map(url => pages.get(url)!), context, remainingBytes(history) - 4096);
        history[index - 1].metadata = { ...context, pages: snapshots };
        this.reading = false;
        this.onChange();
      }
      const user = history[index - 1];
      const links = new Map<string, string>();
      if (!retry && !selectedLink && this.readPages && urls.length < 5) {
        for (const message of history) {
          contextOf(message)?.pages?.forEach((page, i) => page.links?.forEach((link, j) =>
            links.set(linkId(message.id, i, j), link.url)));
        }
      }
      // This callback stays inside the worker. Only the resolved page is
      // returned to the model and stored alongside this turn's other sources.
      const follow = async (id: string) => {
        const url = links.get(id);
        const current = contextOf(user);
        const pages = current?.pages ?? [];
        if (!url || !this.readPages || pages.some(page => page.url === url)) return;
        const [page] = await this.readPages([url], request.signal, true);
        request.signal.throwIfAborted();
        const used = pages.reduce((n, p) => n + new TextEncoder().encode(p.text).length, 0);
        const [snapshot] = fitPages([{ ...page, followed: true }], current, remainingBytes(history) - 4096, used);
        user.metadata = { ...current, pages: [...pages, snapshot] };
        this.onChange();
        return snapshot;
      };
      const stream = await this.transport.sendMessages({
        chatId: this.chatId,
        trigger: "submit-message",
        messageId: undefined,
        messages: history,
        ...(links.size && { body: { follow } }),
        // Never replay local change labels or error details to a provider.
        ...(retry && { body: { replyOnly: true, activity: activity.map(p => ({
          tool: p.toolName, state: p.state === "output-available" ? "finished" : "unconfirmed",
        })) } }),
        abortSignal: request.signal,
      });
      for await (const message of readUIMessageStream({ stream, terminateOnError: true })) {
        if (request.signal.aborted) break;
        if (
          !message.parts.some(
            (part) =>
              part.type === "dynamic-tool" ||
              (part.type === "text" && part.text) || (part.type === "reasoning" && part.state === "streaming"),
          )
        )
          continue;
        if ((message.metadata as { retryable?: boolean } | undefined)?.retryable)
          this.retryId = history.at(-1)?.id;
        this.liveParts = message.parts;
        const thoughts = message.parts.filter(part => part.type === "reasoning");
        const text = thoughts.map(part => part.text).filter(Boolean).join("\n\n");
        if (text) this.thinking.set(message.id, text);
        else this.thinking.delete(message.id);
        const parts = thoughts.length ? message.parts.map(part =>
          part.type === "reasoning" ? { ...part, text: "" } : part) : message.parts;
        this.messages[index] = { ...message, parts: activity.length ? [...activity, ...parts] : parts };
        this.onChange();
      }
    } catch (error) {
      if (!request.signal.aborted) this.retryId = history.at(-1)?.id;
      if (!request.signal.aborted)
        this.error = error instanceof Error ? error.message : "Couldn't finish the reply.";
    } finally {
      if (this.request === request) {
        this.reading = false;
        this.request = undefined;
        this.liveParts = [];
        this.onChange();
      }
    }
  }
}
