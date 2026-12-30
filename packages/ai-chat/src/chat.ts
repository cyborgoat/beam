import { Run } from "./agent.ts";
import { linkId, pageUrls, fitPages, type PageReader, type MessageContext } from "./pages.ts";
import type { TurnHooks, ReplyInfo } from "./recovery.ts";
import type { ChatImage, ChatTextFile, ChatProgressState } from "@x21labs/beam-plugin-sdk";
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

// Only storage and the new draft constrain the composer. Older exchanges
// can be summarized before the transport sends a size-limited request.
export function remainingBytes(messages: UIMessage[]) {
  return Math.max(0, Math.min(960 * 1024, 2 * 1024 * 1024 - 16384 - textBytes(messages)));
}

export function remainingImageBytes(messages: UIMessage[]) {
  return Math.max(0, messages.reduce((left, m) => left - imageBytes(contextOf(m)?.images), imageBudget));
}

export type ThinkingStage = { after: number; text: string };

// The worker consumes the SDK stream directly. Never block Beam's event queue on a reply.
export class Conversation {
  readonly messages: UIMessage[] = [];
  // Only this live conversation owns provider thinking. The message list is
  // also used for autosaves, branching, and follow-up requests.
  readonly thinking = new Map<string, ThinkingStage[]>();
  // A text-only retry carries old tool results alongside the new stream.
  // Only parts received in this request can be active.
  liveParts: UIMessage["parts"] = [];
  private request?: AbortController;
  operation?: ChatProgressState;
  approveSummary?: (signal: AbortSignal) => Promise<boolean>;
  readPages?: PageReader;
  error?: string;
  textPreview?: ChatTextFile;
  imagePreview?: ChatImage;
  branchDraft?: MessageContext & { text: string };
  branchPages?: MessageContext["pages"];
  retryId?: string;
  private run = new Run();
  get canResumeTask() {
    return !!this.retryId && !this.run.uncertain && !!this.run.settled.size;
  }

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
    if (this.operation) return ({
      pages: "Reading pages…", check: "Checking response completeness…", adjust: "Adjusting conversation context…",
      continue: "Continuing response…", history: "Summarizing earlier messages…", files: "Summarizing attachments…",
      approval: "Waiting for your approval", step: "Reviewing results…", recover: "Retrying a smaller step…",
    })[this.operation.phase];
    const last = this.liveParts.filter(part => part.type !== "reasoning" || part.state === "streaming").at(-1);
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
    this.operation = undefined;
    this.request?.abort();
    this.request = undefined;
    this.liveParts = [];
  }

  retry(id: string, task = false) {
    if (this.busy || !id || id !== this.retryId) return;
    const user = this.messages.slice().reverse().find(m => m.role === "user");
    if (user?.id === id) return this.send(textOf(user), contextOf(user), true, undefined, false, task && this.canResumeTask);
  }

  get continuable() {
    const last = this.messages.at(-1);
    const info = last?.metadata as ReplyInfo | undefined;
    if (!this.busy && last?.role === "assistant" && !info?.blocked && !info?.retryable &&
        last.parts.at(-1)?.type === "text" && textOf(last).trim()) return last.id;
  }

  resume(id: string) {
    const user = this.messages.at(-2);
    if (id && this.continuable === id && user?.role === "user")
      return this.send(textOf(user), contextOf(user), true, undefined, true);
  }

  async send(value: string, context?: MessageContext, retry = false, selectedLink?: string, resume = false, task = false) {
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
    if (!retry) this.run = new Run();
    this.retryId = undefined;
    const previous = retry && this.messages.at(-1)?.role === "assistant" ? this.messages.pop() : undefined;
    const activity = previous?.parts.filter(p => p.type === "dynamic-tool") ?? [];
    // A URL in a saved item's title is not a user request to visit that page.
    let linkText = text;
    for (const { start, end } of [...(context?.mentions ?? [])].reverse()) {
      linkText = linkText.slice(0, start) + " " + linkText.slice(end);
    }
    if (selectedLink) context = { ...context, followedLink: true };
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
        this.operation = { phase: "pages", startedAt: Date.now(), total: urls.length };
        const pages = new Map(saved?.filter(p => !p.error).map(p => [p.url, p]));
        const missing = urls.filter(url => !pages.has(url));
        if (missing.length) {
          for (const result of await this.readPages(missing, request.signal, !!selectedLink))
            pages.set(result.url, selectedLink ? { ...result, followed: true } : result);
        }
        if (request.signal.aborted) return;
        const snapshots = fitPages(urls.map(url => pages.get(url)!), context, remainingBytes(history) - 4096);
        history[index - 1].metadata = { ...context, pages: snapshots };
        this.operation = undefined;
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
        body: {
          ...(links.size && { follow }),
          ...(resume && previous && { resume: textOf(previous) }),
          // Never replay local change labels or error details to a provider.
          run: this.run,
          ...(retry && { replyOnly: resume || this.run.uncertain || (!task && !!this.run.settled.size), activity: activity.map(p => ({
            tool: p.toolName, state: p.state === "output-available" ? "finished" : "unconfirmed",
          })) }),
          stage: (phase, current, total) => {
            if (this.request !== request || (!phase && !this.operation)) return;
            this.operation = phase && { phase, current, total, startedAt: Date.now() };
            this.onChange();
          },
          approve: () => this.approveSummary?.(request.signal) ?? Promise.resolve(false),
          remember: (i, summary) => {
            if (this.request !== request) return;
            // Attach the rolling summary to the last covered reply. Branches
            // before it cannot inherit future context. Never mutate shared parts.
            for (let j = 0; j <= i; j++) {
              const m = this.messages[j];
              const metadata = m.metadata as ReplyInfo | undefined;
              if (m.role === "assistant" && (i === j || metadata?.summary))
                this.messages[j] = { ...m, metadata: { ...metadata, summary: j === i ? summary : undefined } };
            }
          },
        } satisfies TurnHooks & Record<string, unknown>,
        abortSignal: request.signal,
      });
      for await (const message of readUIMessageStream({ stream, terminateOnError: true })) {
        if (request.signal.aborted) break;
        if (
          !(resume && message.metadata) && !message.parts.some(
            (part) =>
              part.type === "dynamic-tool" ||
              (part.type === "text" && part.text) || (part.type === "reasoning" && (part.state === "streaming" || part.text)),
          )
        )
          continue;
        if ((message.metadata as { retryable?: boolean } | undefined)?.retryable)
          this.retryId = history.at(-1)?.id;
        this.liveParts = message.parts;
        // Anchor stages to tool counts. These survive live handoff even though
        // restoring the transcript strips all reasoning parts.
        const stages: ThinkingStage[] = [];
        let after = activity.length;
        const parts = message.parts.filter(part => {
          if (part.type === "dynamic-tool") after++;
          if (part.type !== "reasoning") return true;
          if (part.text.trim()) stages.push({ after, text: part.text });
          return false;
        });
        if (!resume) {
          if (stages.length) this.thinking.set(message.id, stages);
          else this.thinking.delete(message.id);
        }
        if (resume && previous) {
          const original = previous.parts.at(-1)!;
          if (original.type !== "text") return;
          const joined = { ...original, text: original.text + textOf(message) };
          this.messages[index] = { ...message, id: previous.id, parts: [...previous.parts.slice(0, -1), joined],
            metadata: { summarized: (previous.metadata as ReplyInfo | undefined)?.summarized, ...message.metadata as ReplyInfo } };
        } else this.messages[index] = { ...message, parts: activity.length ? [...activity, ...parts] : parts };
        this.onChange();
      }
    } catch (error) {
      if (!request.signal.aborted) this.retryId = history.at(-1)?.id;
      if (!request.signal.aborted)
        this.error = error instanceof Error ? error.message : "Couldn't finish the reply.";
    } finally {
      if (this.request === request) {
        this.operation = undefined;
        this.request = undefined;
        this.liveParts = [];
        this.onChange();
      }
    }
  }
}
