import { useLayoutEffect, useRef, useState } from "react";
import type { ChatSessions } from "@beam/plugin-sdk";
import { agentRequest } from "./access";
import type { Drafts } from "./chatDraft";

// Only the built-in worker supplies the profile's storage scope.
export function historyScope(sessions?: ChatSessions) {
  return sessions && "historyScope" in sessions && typeof sessions.historyScope === "string"
    ? sessions.historyScope : undefined;
}

// A session can be hidden without unmounting. Publish IDs only, never draft contents.
export function useHistoryProtection(sessions: ChatSessions | undefined, drafts: Drafts) {
  const [dirtyId, setDirtyId] = useState<string>();
  const scope = historyScope(sessions);
  const [token] = useState(() => crypto.randomUUID());
  const pending = useRef(Promise.resolve());
  const active = sessions?.activeId;
  const protectedIds = sessions?.items.filter(item =>
    item.busy || item.id === dirtyId || drafts.has(item.id)).map(item => item.id).join(",");
  useLayoutEffect(() => {
    if (!scope) return;
    pending.current = pending.current.then(() => agentRequest<void>("history.live", {
      token, scope, active, protected: protectedIds?.split(",").filter(Boolean) ?? [],
    })).catch(console.error);
  }, [token, scope, active, protectedIds]);
  useLayoutEffect(() => {
    if (!scope) return;
    return () => {
      pending.current = pending.current.then(() => agentRequest<void>("history.live", { token })).catch(console.error);
    };
  }, [scope, token]);
  return setDirtyId;
}
