import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { commands } from "../bindings";

export const AI_CHAT_ID = "ai-chat";

export type Provider = {
  id: string;
  name: string;
  icon: string;
  description: string;
  selected: boolean;
  revision: number;
  source: string;
  tools: boolean;
  allowed: boolean;
  commands: { id: string; title: string; argument: boolean }[];
};
export type Status = {
  profile: string;
  enabled: boolean;
  providers: Provider[];
  model: string;
  endpoint: string;
};
export async function agentRequest<T = Status>(
  op: string,
  value?: unknown,
  provider?: Pick<Provider, "id" | "revision" | "source">,
  profile?: string,
): Promise<T> {
  return JSON.parse(
    await commands.agentRequest(
      JSON.stringify({
        op,
        value,
        id: provider?.id,
        revision: provider?.revision,
        source: provider?.source,
        profile,
      }),
    ),
  );
}

export function useAgentStatus(active: boolean) {
  const [status, set] = useState<Status>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    let tick = 0;
    const refresh = () => {
      const request = ++tick;
      void agentRequest("status")
        .then((data) => {
          if (live && tick === request) set(data);
        })
        .catch(() => {
          if (live) set(undefined);
        });
    };
    const listeners = ["beam://agent-settings", "beam://plugins-changed"].map((event) =>
      listen(event, refresh),
    );
    refresh();
    return () => {
      live = false;
      for (const unlisten of listeners)
        void unlisten.then(
          (stop) => stop(),
          () => {},
        );
    };
  }, [active]);
  return [active ? status : undefined, set] as const;
}
