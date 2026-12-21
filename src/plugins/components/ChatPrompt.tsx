import { ArrowUp, Square } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ChatView } from "@beam/plugin-sdk";
import { ignoreKey } from "../../useLauncherFocus";
import { Button } from "../../ui/controls";
import { InlineAction } from "./InlineAction";
import type { Dispatch, Run } from "./ViewTools";

export function ChatPrompt({ composerRef, view, run, dispatch, actionsTrigger, drafts, initialDraft }: {
  composerRef?: (node: HTMLFormElement | null) => void;
  view: ChatView; run: Run; dispatch: Dispatch; actionsTrigger: ReactNode;
  drafts?: Map<string, string>; initialDraft?: string;
}) {
  const sessionId = view.sessions?.activeId ?? view.navigationKey;
  const [draft, setDraft] = useState(() => initialDraft ?? (sessionId ? drafts?.get(sessionId) ?? "" : ""));
  useEffect(() => {
    if (initialDraft && sessionId) {
      // The destination may already be displaying this conversation.
      setDraft(initialDraft);
      drafts?.set(sessionId, initialDraft);
    }
  }, [drafts, sessionId, initialDraft]);
  function edit(value: string) {
    if (sessionId) drafts?.set(sessionId, value);
    setDraft(value);
  }
  const input = useRef<HTMLTextAreaElement>(null);
  const { stopAction } = view;

  return <div className="ext-compose-row">
    {view.attachAction && <InlineAction action={{ ...view.attachAction, icon: view.attachAction.icon ?? "paperclip" }} run={run} />}
    <form ref={composerRef} className="ext-prompt" onSubmit={event => {
      event.preventDefault();
      if (!draft.trim() || stopAction) return;
      dispatch({ type: "chat_submit", value: draft });
      edit("");
      input.current?.focus();
    }}>
      <textarea ref={input} data-session-id={sessionId} autoFocus dir="auto" aria-label="Message" placeholder={view.placeholder ?? "Message…"}
        rows={Math.min(5, draft.split("\n").length)} value={draft} onChange={e => edit(e.target.value)}
        onKeyDown={e => {
          if (ignoreKey(e) || e.key !== "Enter" || e.shiftKey) return;
          e.preventDefault();
          if (!e.repeat) e.currentTarget.form?.requestSubmit();
        }} />
      {stopAction ? <Button type="button" aria-label={stopAction.label} title={stopAction.label}
        onClick={() => { run(stopAction); input.current?.focus(); }}>
        <Square size={12} fill="currentColor" />
      </Button> : <Button type="submit" aria-label="Send" disabled={!draft.trim()}><ArrowUp size={17} /></Button>}
    </form>
    {actionsTrigger}
  </div>;
}
