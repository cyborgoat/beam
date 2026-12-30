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
  primaryCommand: string | null;
  transfer?: { format: string; direction: "source" | "destination"; key: string; description: string } | null;
  commands: { id: string; title: string; argument: boolean }[];
};
export type SearchProvider = "brave" | "tavily" | "exa" | "custom";
export type SearchStatus = { provider: SearchProvider; host: string; revision: number };
export type Status = {
  search?: SearchStatus | null;
  profile: string;
  enabled: boolean;
  providers: Provider[];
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

export async function openAgentDestination(payload: unknown): Promise<void> {
  const { id, revision } = payload as { id: string; revision: number };
  await commands.agentRequest(JSON.stringify({ id, revision, op: "open", value: payload }));
}

export function useAgentStatus() {
  const [state, set] = useState<Status>();
  const [error, problem] = useState("");
  const [busy, setBusy] = useState(false);
  function update(change: Promise<Status>) {
    setBusy(true);
    problem("");
    void change
      .then(set)
      .catch((reason) => problem(String(reason)))
      .finally(() => setBusy(false));
  }

  useEffect(() => {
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
  }, []);
  return { state, busy, error, update };
}
