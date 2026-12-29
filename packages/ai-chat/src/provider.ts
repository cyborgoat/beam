import { createParser } from "eventsource-parser";
import type { CommandContext } from "@x21labs/beam-plugin-sdk";
import { connectionMessage, statusMessage } from "./diagnostics.ts";
import { imageBudget } from "./images.ts";
import { localClock } from "./clock.ts";
import { answerFilter, type References } from "./privacy.ts";

export type Connection = { endpoint: string; model: string };
export type WireMessage = { role: string; content: unknown; [key: string]: unknown };
export type Delta = {
  content?: string;
  reasoning?: string;
  reasoning_content?: string;
  tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
};

export class ChatError extends Error {}
export class Overflow extends ChatError {
  constructor() {
    super("This request still exceeds the model’s limit. Shorten the prompt, remove attachments or try a larger model.");
  }
}
export class Rejected extends ChatError {
  status: number;
  constructor(status: number, images: boolean) {
    super(images && [400,415,422].includes(status)
      ? `HTTP ${status}. The model rejected this request. Use a vision-capable model or edit the prompt to remove images.`
      : `HTTP ${status}. ${statusMessage(status)}`);
    this.status = status;
  }
}

// Match only error envelopes. Never show, store or match against the model's answer.
function exceedsContext(error: unknown) {
  const detail = error as { code?: unknown; type?: unknown; message?: unknown };
  const text = typeof error === "string" ? error : [detail?.code, detail?.type, detail?.message].join(" ");
  return /context_(?:length|window)_exceeded|(?:prompt|input)_too_long|maximum context length|(?:context (?:length|window)|input (?:length|tokens?)).{0,50}(?:exceed|too (?:large|long)|limit)|(?:exceed|larger than).{0,50}(?:context (?:length|window)|input token limit)|(?:prompt|input|messages?) (?:is |are )?too (?:long|large)|too many (?:input )?tokens|(?:input|prompt).{0,25}exceeds.{0,25}token|(?:上下文|输入).{0,15}(?:过长|超出|超过)/i.test(text);
}

export function provider(http: CommandContext["http"], config: Connection, signal?: AbortSignal) {
  let remaining = 32;
  async function request(messages: WireMessage[], tools: unknown[], append: (delta: Delta) => void) {
    signal?.throwIfAborted();
    const clock = "Local clock: " + JSON.stringify(localClock()) + ". ";
    const first = messages[0];
    const body = JSON.stringify({
      model: config.model.trim(), stream: true,
      messages: first?.role === "system"
        ? [{ ...first, content: clock + first.content }, ...messages.slice(1)]
        : [{ role: "system", content: clock }, ...messages],
      ...(tools.length && { tools }),
    });
    let images = 0;
    for (const { content } of messages) if (Array.isArray(content))
      for (const part of content) images += part.image_url?.url?.length ?? 0;
    if (images > imageBudget || new TextEncoder().encode(body).length > 1024 * 1024 + images)
      throw new Overflow();

    let finished = false, malformed = false, received = false;
    let reason = "";
    let failure: unknown;
    type Payload = { error?: unknown; choices?: { message?: Delta; delta?: Delta; finish_reason?: string }[] };
    function consume(payload: Payload, buffered = false) {
      if (payload.error) { failure = payload.error; return; }
      const choice = payload.choices?.[0];
      const delta = buffered ? choice?.message : choice?.delta;
      if (delta) {
        if (delta.content || delta.reasoning || delta.reasoning_content || delta.tool_calls?.length) received = true;
        append(delta);
        if (buffered) finished = true;
      }
      if (choice?.finish_reason) {
        finished = true;
        const next = choice.finish_reason;
        if (next === "content_filter" || (reason !== "content_filter" && reason !== "length"))
          reason = next === "max_tokens" ? "length" : next;
      }
    }
    const parser = createParser({ onEvent({ data }) {
      if (data.trim() === "[DONE]") finished = true;
      else consume(JSON.parse(data));
    } });
    function feed(chunk: string) {
      if (signal?.aborted || malformed || failure) return;
      try { parser.feed(chunk); } catch { malformed = true; }
    }
    if (remaining-- <= 0) throw new ChatError("Model request limit reached. Resume to continue.");
    let response;
    try {
      response = await http(config.endpoint, { method: "POST", signal, body, onChunk: feed });
    } catch (error) {
      signal?.throwIfAborted();
      throw new ChatError(connectionMessage(error));
    }
    signal?.throwIfAborted();
    const { status } = response;
    if (response.body.trimStart().startsWith("{")) {
      try {
        const json = JSON.parse(response.body);
        if (status >= 400) failure = json.error ?? json.detail ?? json;
        else consume(json, true);
      } catch { malformed = true; }
    } else feed("\n\n");
    if (!received && (status === 413 ||
        (([400, 422].includes(status) || status === 200 && failure) && exceedsContext(failure ?? response.body))))
      throw new Overflow();
    if (status < 200 || status >= 300) throw new Rejected(status, images > 0);
    if (malformed || failure || !finished) throw new ChatError("Incomplete response. Check the Base URL in Beam AI settings.");
    return reason;
  }

  // Auxiliary requests use the same provider and cancellation path, but cannot
  // invoke tools, write to the transcript, or trigger their own recovery.
  async function auxiliary(system: string, input: string, refs: References) {
    let output = "", called = false;
    const filter = answerFilter(refs);
    const reason = await request([{ role: "system", content: system }, { role: "user", content: input }], [], delta => {
      if (delta.tool_calls?.length) called = true;
      if (typeof delta.content === "string") output += filter(delta.content);
    });
    output = (output + filter("", true)).trim();
    if (!output || called || (reason && reason !== "stop"))
      throw new ChatError("The model could not finish summarizing. Shorten the request or try another model.");
    return output;
  }
  return { request, auxiliary };
}
