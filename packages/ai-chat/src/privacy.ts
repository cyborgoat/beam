import type { UIMessage } from "ai";
import type { ChatContext } from "@x21labs/beam-plugin-sdk";
import type { Call, Result } from "./agent.ts";

// Keep record keys out of model context. Handles belong to one provider and one turn.
export class References {
  private handles = new Map<string, string>();
  private records = new Map<string, { plugin: string; id: string }>();
  private substitutions = new Map<string, string>();

  register(plugin: string, id: string, title?: string) {
    const key = JSON.stringify([plugin, id]);
    let ref = this.handles.get(key);
    if (!ref) {
      ref = "beam_ref_" + (this.handles.size + 1);
      this.handles.set(key, ref);
      this.records.set(ref, { plugin, id });
    }
    const label = title || "the item";
    this.substitutions.set(ref, label);
    if (id.length >= 6) this.substitutions.set(id, label);
    return ref;
  }

  result(plugin: string, value: unknown) {
    const refs = this;
    return JSON.stringify(value, function (field, data) {
      if (field !== "id" || typeof data !== "string") return data;
      const label = this.title ?? this.path ?? this.name;
      return refs.register(plugin, data, typeof label === "string" ? label : undefined);
    });
  }

  resolve(call: Call): Call {
    if (!call.name.includes("__")) return call;
    const args = JSON.parse(call.args || "{}");
    if (typeof args?.id !== "string") return call;
    const record = this.records.get(args.id);
    if (!record || !call.name.startsWith(record.plugin + "__")) throw Error("Unknown reference");
    return { ...call, args: JSON.stringify({ ...args, id: record.id }) };
  }

  hide(value: string, label: string) {
    if (value) this.substitutions.set(value, label);
  }

  visible(text: string) {
    return text.replace(/[a-zA-Z0-9_-]+(?:\/\d+\/\d+)?/g, token => {
      const bare = token.replace(/^_+|_+$/g, "");
      const replacement = this.substitutions.get(token) ?? this.substitutions.get(bare) ?? visibleToken(bare);
      return replacement ?? token;
    });
  }
}

function visibleToken(token: string) {
  if (/^beam_ref_\d+$/i.test(token)) return "the item";
  if (/^user-\d+\/\d+\/\d+$/.test(token)) return "the link";
}

// Hold an incomplete identifier until the next delta. Also handle providers
// that embed private reasoning in the content channel.
export function answerFilter(refs: References, onThinking?: (text: string) => void) {
  let pending = "";
  let hidden = false;
  return (chunk: string, end = false) => {
    pending += chunk;
    let output = "";
    function flush(value: string) {
      if (hidden) onThinking?.(refs.visible(value));
      else output += refs.visible(value);
    }
    while (pending) {
      const tag = hidden ? "</think>" : "<think>";
      const index = pending.toLowerCase().indexOf(tag);
      if (index >= 0) {
        flush(pending.slice(0, index));
        pending = pending.slice(index + tag.length);
        hidden = !hidden;
        continue;
      }
      const tail = end ? "" : pending.match(/(?:<[\/a-z]*|[a-z0-9_:/-]+)$/i)?.[0] ?? "";
      flush(pending.slice(0, pending.length - tail.length));
      pending = tail;
      break;
    }
    return output;
  };
}

// Apply the same presentation boundary when loading older quick chats and tabs.
// Prompt text and file contents stay unchanged, including user-supplied identifiers.
export function restoreMessages(messages: UIMessage[]) {
  let refs = new References();
  for (const message of messages) {
    if (message.role === "user") {
      refs = new References();
      for (const mention of (message.metadata as ChatContext | undefined)?.mentions ?? []) {
        if (mention.item) refs.register(mention.pluginId, mention.item.id, mention.item.title);
      }
      continue;
    }
    if (message.role !== "assistant") continue;
    message.parts = message.parts.filter(part => part.type !== "reasoning");
    for (const part of message.parts) {
      if (part.type !== "dynamic-tool") continue;
      refs.hide(part.toolName, "the action");
      if (part.toolCallId.length >= 4) refs.hide(part.toolCallId, "the action");
      const id = (part.input as { id?: unknown } | undefined)?.id;
      if (typeof id === "string" && id.length >= 6) refs.hide(id, "the item");
      part.input = {};
      if (part.state === "output-error") part.errorText = "Action skipped or unsuccessful";
    }
    for (const part of message.parts) {
      if (part.type === "text") part.text = answerFilter(refs)(part.text, true);
      if (part.type !== "dynamic-tool" || part.state !== "output-available") continue;
      const result = part.output as Result;
      if (typeof result?.summary === "string") result.summary = refs.visible(result.summary);
      if (result?.open?.argument) result.open.argument = refs.visible(result.open.argument);
    }
  }
  return messages;
}
