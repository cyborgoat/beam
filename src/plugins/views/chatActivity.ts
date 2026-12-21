import type { ChatActivity } from "@beam/plugin-sdk";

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
