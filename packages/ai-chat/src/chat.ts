import { readUIMessageStream, type ChatTransport, type UIMessage } from "ai";

export function textOf(message: UIMessage) {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n\n");
}

// The worker consumes the SDK stream directly. Never block Beam's event queue on a reply.
export class Conversation {
  readonly messages: UIMessage[] = [];
  private request?: AbortController;
  error?: string;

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
    const message = this.messages.at(-1);
    if (message?.role === "user") return "Waiting for reply…";
    if (!message?.parts.some((part) => part.type === "dynamic-tool")) return;
    const last = message.parts.at(-1);
    if (last?.type === "text" && last.text) return;
    const running = message.parts.some(
      (part) => part.type === "dynamic-tool" &&
        (part.state === "input-streaming" || part.state === "input-available"),
    );
    return running ? "Running tools…" : "Preparing reply…";
  }

  stop() {
    this.request?.abort();
    this.request = undefined;
  }

  async send(value: string) {
    const text = value.trim();
    if (!text || this.busy) return;
    this.error = undefined;
    const request = (this.request = new AbortController());
    this.messages.push({ id: "user-" + this.messages.length, role: "user", parts: [{ type: "text", text }] });
    const index = this.messages.length;
    try {
      const stream = await this.transport.sendMessages({
        chatId: this.chatId,
        trigger: "submit-message",
        messageId: undefined,
        messages: this.messages.slice(),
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
        this.messages[index] = message;
        this.onChange();
      }
    } catch (error) {
      if (!request.signal.aborted)
        this.error = error instanceof Error ? error.message : "Couldn't finish the reply.";
    } finally {
      if (this.request === request) {
        this.request = undefined;
        this.onChange();
      }
    }
  }
}
