import { defineCommand, definePlugin, type CommandContext, type PluginEvent } from "@x21labs/beam-plugin-sdk";
import type { UIMessage } from "ai";
import { contextOf, remainingBytes, remainingImageBytes, textOf } from "./chat";
import { Sessions } from "./sessions";
import { connect, type Result } from "./agent";
import type { ReplyInfo } from "./recovery";
import { liveTransport } from "./live";
import { destinationActions } from "./destinations.ts";

// The optional chatActivity fields are ignored by earlier SDK v1 hosts.
function activityLabel(activity: import("@x21labs/beam-plugin-sdk").ChatActivity[]) {
  const calls = activity.filter((a) => a.kind === "tool");
  if (!calls.length) return undefined;
  const pending = calls.find((c) => c.state === "pending");
  if (pending) return pending.name + "…";
  const failed = calls.filter((c) => c.state === "error" || c.state === "unavailable").length;
  if (failed) return failed + " of " + calls.length + " skipped or failed";
  return calls.length === 1 ? "1 action" : calls.length + " actions";
}

function activityOf(message: UIMessage, liveParts?: UIMessage["parts"]) {
  const activity: import("@x21labs/beam-plugin-sdk").ChatActivity[] = [];
  for (const part of message.parts) {
    if (part.type === "dynamic-tool") {
      activity.push({
        kind: "tool",
        name: part.toolName === "suggest_open" ? "Plugin shortcut" :
          part.toolName === "get_current_time" ? "Local time" :
          part.toolName === "web_search" ? "Web Search" :
          part.toolName === "follow_link" || part.toolName === "read_search_result" ? "Read webpage" : part.title || "Plugin action",
        input: "",
        output: part.state === "output-available" ? (part.output as Result)?.summary :
          part.state === "output-error" ? (part.toolName === "web_search" || part.toolName === "read_search_result"
            ? part.errorText : "Action skipped or unsuccessful") : undefined,
        state:
          part.state === "output-available"
            ? "success"
            : part.state === "output-error"
              ? "error"
              : liveParts?.includes(part)
                ? "pending"
                : "unavailable",
      });
    }
  }
  return activity;
}

async function newChat(ctx: CommandContext, fresh = false) {
  const { endpoint, model } = ctx.preferences;
  const setupRequired =
    !ctx.preferences["network.profileId"] ||
    !endpoint?.trim() ||
    !model?.trim();
  const transport = liveTransport(
    ctx.http,
    { endpoint, model },
    ctx.capabilities.includes("agent") ? connect : undefined,
  );
  return { setupRequired, sessions: await Sessions.load(ctx, transport, fresh) };
}

const chat = defineCommand<Awaited<ReturnType<typeof newChat>>>({
  async init(ctx) {
    const state = await newChat(ctx, !!ctx.argument);
    if (ctx.presentation === "tab" && ctx.capabilities.includes("chatPanel")) {
      await state.sessions.openPanel();
    } else if (ctx.argument && !state.setupRequired) {
      state.sessions.send(ctx.argument);
    }
    return state;
  },
  async exportState({ sessions }) {
    await sessions.flush();
    return sessions.transfer();
  },
  async restoreState(snapshot, ctx) {
    const state = await newChat(ctx);
    await state.sessions.openPanel(snapshot);
    return state;
  },
  render({ sessions, setupRequired }, ctx) {
    const panel = ctx.capabilities.includes("chatPanel");
    const { messages, busy, error, progress } = sessions.current;
    const problem = error ?? sessions.saveError;
    return {
      kind: "chat",
      title: "Beam AI",
      tab: panel ? { title: "Beam AI", documentId: "chat-panel", dirty: false, panel: true } : undefined,
      setupRequired,
      badge: setupRequired ? undefined : { label: ctx.preferences.model },
      navigationKey: sessions.activeId,
      canGoBack: false,
      branchDraft: sessions.current.branchDraft,
      retryId: sessions.current.retryId,
      resumeTask: sessions.current.canResumeTask,
      operation: sessions.current.operation,
      remainingBytes: busy ? undefined : remainingBytes(messages),
      remainingImageBytes: busy ? undefined : remainingImageBytes(messages),
      textPreview: sessions.current.textPreview,
      imagePreview: sessions.current.imagePreview,
      sessions: sessions.view,
      placeholder: messages.length ? "Ask a follow-up…" : "Message Beam AI…",
      stopAction: busy ? { id: "stop", label: "Stop generating" } : undefined,
      status: setupRequired
        ? { kind: "empty", message: "Set up an LLM profile to start chatting" }
        : problem
          ? { kind: "error", message: problem }
          : progress
            ? { kind: "loading", message: progress }
            : !messages.length
              ? { kind: "empty", message: "How can I help?" }
              : undefined,
      messages: messages.map((message, index) => {
        const generating = busy && index === messages.length - 1;
        const body = textOf(message);
        const info = message.role === "assistant" ? message.metadata as ReplyInfo | undefined : undefined;
        const notice = info?.cutoff ? {
          limit: "The reply reached the model’s length limit.",
          possible: "This response may be incomplete.",
          repeated: "The model returned no new text.",
        }[info.cutoff] : info?.summarized ? "Beam used a summary. The original messages are still here." : undefined;
        const context = contextOf(message);
        const activity = activityOf(message, generating ? sessions.current.liveParts : undefined);
        const stages = sessions.current.thinking.get(message.id) ?? [];
        stages.forEach(({ after, text }, i) => activity.splice(after + i, 0, {
          kind: "thinking", text, active: generating && progress === "Thinking…" && i === stages.length - 1,
        }));
        return {
          id: message.id,
          role: message.role,
          mentions: context?.mentions,
          sources: message.role === "assistant" ? message.parts.flatMap(part =>
            part.type === "dynamic-tool" && part.toolName === "web_search" && part.state === "output-available"
              ? (part.output as Result)?.sources ?? [] : []) :
            context?.pages?.map(({ url, title, error, truncated, links }) => ({
            url, links, label: (title || new URL(url).hostname) + (error ? " · " + error : truncated ? " · Partial" : ""),
          })),
          textFiles: context?.textFiles?.map(({ name, sizeBytes }) => ({ name, sizeBytes })),
          images: context?.images?.map(({ name, thumbnail, width, height }) => ({ name, thumbnail, width, height })),
          body,
          notice: generating ? undefined : notice,
          bodyFormat: message.role === "assistant" && (body.length < 87000 || body.length <= 262144 &&
            new TextEncoder().encode(body).length <= 262144) ? "markdown" : "text",
          activity,
          activityLabel: activityLabel(activity),
          actions:
            message.role === "assistant" && !generating
              ? [
                  ...destinationActions(message),
                  ...(index === messages.length - 1 && sessions.current.continuable === message.id
                    ? [{ id: "chat.continue", label: "Continue" }] : []),
                  ...(body ? [{ id: "copy", label: "Copy Response", icon: "copy" }] : []),
                ]
              : undefined,
        };
      }),
    };
  },
  async onEvent(
    event: PluginEvent | { type: "panel_open"; snapshot?: string } | { type: "panel_close" },
    { sessions, setupRequired },
    ctx,
  ) {
    if (event.type === "panel_open")
      return sessions.openPanel(event.snapshot ? JSON.parse(event.snapshot) : undefined);
    if (event.type === "panel_close") return sessions.finish();
    if (event.type === "pop" || event.type === "preferences_change") {
      await sessions.finish();
      sessions.dispose();
      return event.type === "pop" ? ctx.popToRoot() : newChat(ctx);
    }
    if (event.type === "chat_submit") {
      if (!setupRequired) sessions.send(event.value, event.context, undefined, event.sessionId);
      return;
    }
    if (event.type !== "action") return;
    if (event.actionId === "chat.follow") {
      const message = sessions.current.messages.find(m => m.id === event.itemId);
      if (message && Array.isArray(event.payload) && event.payload.every(Number.isSafeInteger)) {
        const [page, index] = event.payload;
        const link = contextOf(message)?.pages?.[page]?.links?.[index];
        if (link && !setupRequired) sessions.send("Read this linked page and summarize it.", undefined, link.url);
      }
      return;
    }
    if (event.actionId === "chat.preview" || event.actionId === "chat.previewImage") {
      const message = sessions.current.messages.find(m => m.id === event.itemId);
      const context = message && contextOf(message);
      const index = typeof event.payload === "number" ? event.payload : -1;
      sessions.current.textPreview = event.actionId === "chat.preview" ? context?.textFiles?.[index] : undefined;
      sessions.current.imagePreview = event.actionId === "chat.previewImage" ? context?.images?.[index] : undefined;
      return;
    }
    if (event.actionId === "copy") {
      const message = sessions.current.messages.find((m) => m.id === event.itemId);
      if (!message || message.role === "system") return;
      await ctx.copyText(textOf(message));
      await ctx.showToast(message.role === "user" ? "Prompt copied" : "Response copied");
    } else {
      await sessions.action(event.actionId, event.itemId, event.confirmed, event.payload);
    }
  },
});

definePlugin({ commands: { chat } });
