import type { ChatMessage } from "@x21labs/beam-plugin-sdk";
import type { UIMessage } from "ai";
import type { Result } from "./agent.ts";

type Destination = NonNullable<Result["open"]>;

export function destinationActions(message: UIMessage): NonNullable<ChatMessage["actions"]> {
  const groups = new Map<string, { open: Destination; count: number }>();
  for (const part of message.parts) {
    if (part.type !== "dynamic-tool" || part.state !== "output-available") continue;
    const open = (part.output as Result)?.open;
    if (!open) continue;
    const manual = part.toolName === "suggest_open";
    // Keep different manual prefills. A batch of edits should open the whole list.
    const key = JSON.stringify([open.id, open.command, manual, manual && open.argument]);
    const group = groups.get(key);
    if (!group) groups.set(key, { open, count: 1 });
    else if (!manual) group.count++;
  }
  return [...groups.values()].map(({ open, count }, index) => {
    const title = open.plugin || open.title;
    const subtitle = count > 1 ? count + " changes applied" : open.argument || open.title;
    return {
      id: "agent.open." + index,
      label: "Open " + title,
      icon: open.icon || "arrow-up-right",
      card: { pluginId: open.id, title, subtitle: subtitle === title ? "Continue in Beam" : subtitle },
      payload: count > 1 ? { ...open, argument: undefined } : open,
    };
  });
}
