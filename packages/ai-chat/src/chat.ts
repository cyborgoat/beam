import type { ChatContext, ChatTextFile } from "@x21labs/beam-plugin-sdk";
import { readUIMessageStream, type ChatTransport, type UIMessage } from "ai";

export function textOf(message: UIMessage) {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n\n");
}

export function contextOf(message: UIMessage): ChatContext | undefined {
  return message.role === "user" ? message.metadata as ChatContext | undefined : undefined;
}

// Reserve room for tool definitions and the system prompt. The transport still
// checks the exact serialized size before each network request.
export function remainingBytes(messages: UIMessage[]) {
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
  const history = messages.map(m => ({ role: m.role, content: textOf(m), files: contextOf(m)?.textFiles }));
  return Math.max(0, Math.min(960 * 1024 - bytes(history), 2 * 1024 * 1024 - 4096 - bytes(messages)));
}

// The worker consumes the SDK stream directly. Never block Beam's event queue on a reply.
export class Conversation {
  readonly messages: UIMessage[] = [];
  // A text-only retry carries old tool results alongside the new stream.
  // Only parts received in this request can be active.
  liveParts: UIMessage["parts"] = [];
  private request?: AbortController;
  error?: string;
  textPreview?: ChatTextFile;
  branchDraft?: ChatContext & { text: string };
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
    this.request?.abort();
    this.request = undefined;
    this.liveParts = [];
  }

  retry(id: string) {
    if (this.busy || !id || id !== this.retryId) return;
    const user = this.messages.slice().reverse().find(m => m.role === "user");
    if (user?.id === id) return this.send(textOf(user), contextOf(user), true);
  }

  async send(value: string, context?: ChatContext, retry = false) {
    // Mention offsets refer to the untrimmed composer text.
    const text = context?.mentions?.length ? value : value.trim();
    if (!text.trim() || this.busy) return;
    this.error = undefined;
    const request = (this.request = new AbortController());
    this.retryId = undefined;
    const previous = retry && this.messages.at(-1)?.role === "assistant" ? this.messages.pop() : undefined;
    const activity = previous?.parts.filter(p => p.type === "dynamic-tool") ?? [];
    if (!retry) this.messages.push({ id: "user-" + this.messages.length, role: "user", ...(context && { metadata: context }), parts: [{ type: "text", text }] });
    const index = this.messages.length;
    const history = this.messages.slice();
    if (previous) this.messages.push(previous);
    try {
      const stream = await this.transport.sendMessages({
        chatId: this.chatId,
        trigger: "submit-message",
        messageId: undefined,
        messages: history,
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
              ((part.type === "text" || part.type === "reasoning") && part.text),
          )
        )
          continue;
        if ((message.metadata as { retryable?: boolean } | undefined)?.retryable)
          this.retryId = history.at(-1)?.id;
        this.liveParts = message.parts;
        this.messages[index] = activity.length ? { ...message, parts: [...activity, ...message.parts] } : message;
        this.onChange();
      }
    } catch (error) {
      if (!request.signal.aborted) this.retryId = history.at(-1)?.id;
      if (!request.signal.aborted)
        this.error = error instanceof Error ? error.message : "Couldn't finish the reply.";
    } finally {
      if (this.request === request) {
        this.request = undefined;
        this.liveParts = [];
        this.onChange();
      }
    }
  }
}
