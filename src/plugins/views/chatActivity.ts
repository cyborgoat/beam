import { t } from "../../i18n.ts";
import type { ChatActivity, ChatView } from "@beam/plugin-sdk";
import type { ToolRun } from "../../ai/broker";

export function formatElapsed(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const pad = (value: number) => String(value).padStart(2, "0");
  return (hours ? hours + ":" : "") + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

type Tool = Extract<ChatActivity, { kind: "tool" }>;
type ToolGroup = {
  kind: "tool";
  name: string;
  count: number;
  pending: number;
  failed: number;
  details: Tool[];
};

export type ActivityGroup = Exclude<ChatActivity, Tool> | ToolGroup;

export type ChatProgress = { label: string; run?: ToolRun };
export type ActiveStage = ChatProgress & { target?: ActivityGroup; paused?: boolean };

// The expandable Thinking row already shows progress. Hiding the extra
// progress line must not bring back the generic loading footer.
export function chatIndicators({ status, stopAction, messages }: ChatView, ai: boolean, run?: ToolRun) {
  if (!ai || !stopAction) return { status };
  const loading = status?.kind === "loading";
  const thinking = messages.at(-1)?.activity?.some(row => row.kind === "thinking" && row.active);
  return {
    status: loading ? undefined : status,
    progress: thinking && !run ? undefined : { label: loading ? status.message : t("Working…"), run },
  };
}

// A batch can contain several pending tools. Highlight one stage, without
// implying that every queued call is executing or awaiting its own approval.
export function activeStage(groups: ActivityGroup[], { label, run }: ChatProgress): ActiveStage {
  if (run?.pausedAt !== undefined) return { label: t("Waiting for your approval"), paused: true, run };
  if (run?.label) return { label: run.label, run };
  const pending = groups.filter(group => group.kind === "tool" && group.pending);
  const target = pending.length === 1 ? pending[0] : undefined;
  if (target?.kind === "tool") return { label: target.name + "…", target, run };
  if (run) return { label: run.count === 1 ? t("Running tool…") : t("Running {0} tools…", run.count), run };
  return { label, target: groups.find(group => group.kind === "thinking" && group.active) };
}

// Group display rows only. Calls with the same name may have used different
// private inputs, even when their visible summaries are identical.
export function groupActivity(parts: ChatActivity[]): ActivityGroup[] {
  const thoughts = new Set<string>();
  const tools = new Map<string, ToolGroup>();
  let active = false;
  for (const part of parts) {
    if (part.kind === "thinking") {
      if (part.text.trim()) thoughts.add(part.text.trim());
      active ||= part.active;
      continue;
    }
    let group = tools.get(part.name);
    if (!group) {
      group = { kind: "tool", name: part.name, count: 0, pending: 0, failed: 0, details: [] };
      tools.set(part.name, group);
    }
    group.count++;
    if (part.state === "pending") group.pending++;
    if (part.state === "error" || part.state === "unavailable") group.failed++;
    if (!group.details.some(d => d.state === part.state && d.input === part.input && d.output === part.output)) {
      group.details.push(part);
    }
  }
  const groups: ActivityGroup[] = [...tools.values()];
  if (thoughts.size || active) {
    groups.unshift({ kind: "thinking", text: [...thoughts].join("\n\n"), active });
  }
  return groups;
}
