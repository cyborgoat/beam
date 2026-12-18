import { ArrowDown, ArrowUp, MessageSquareText, Square } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChatView } from "@beam/plugin-sdk";
import { ignoreKey } from "../../useLauncherFocus";
import { Button } from "../../ui/controls";
import { AttachmentList, Content } from "../components/Content";
import { InlineAction } from "../components/InlineAction";
import { Status, type Dispatch, type Run } from "../components/ViewTools";

export default function ChatBody({ view, run, dispatch, openLink, actionsTrigger, feedback, grip }: {
  actionsTrigger: ReactNode; feedback: ReactNode; grip: ReactNode;
  view: ChatView; run: Run; dispatch: Dispatch; openLink?: (url: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [following, setFollowing] = useState(true);
  const transcript = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const pane = transcript.current!;
    if (!following) return;
    const follow = () => { pane.scrollTop = pane.scrollHeight; };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(pane);
    observer.observe(pane.firstElementChild!);
    return () => observer.disconnect();
  }, [following]);

  function send() {
    if (!draft.trim() || view.stopAction) return;
    dispatch({ type: "chat_submit", value: draft });
    setDraft("");
    setFollowing(true);
    input.current?.focus();
  }

  const empty = !view.messages.length;
  return <div className="ext-chat">
    <div ref={transcript} className="ext-scroll" aria-label="Conversation" role="log"
      onScroll={({ currentTarget: el }) => setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 28)}>
      <div className="ext-messages" data-empty={empty || undefined}>
        {empty && (!view.status || view.status.kind === "empty") && <div className="ext-welcome">
          <MessageSquareText size={26} strokeWidth={1.6} aria-hidden="true" />
          <strong>{view.status?.kind === "empty" ? view.status.message : "Start a conversation"}</strong>
          {!view.status && <span>Enter to send · Shift + Enter for a new line</span>}
        </div>}
        {view.messages.map(message => <article key={message.id} data-role={message.role}>
          {message.author || message.role !== "user"
            ? <strong>{message.author ?? message.role}</strong>
            : <span className="sr-only">You</span>}
          <Content view={message} openLink={openLink} />
          {message.attachments && <AttachmentList attachments={message.attachments} onAction={a => run(a, message.id)} />}
          <div className="ext-inline-actions">
            {message.sources?.map(source => <button className="text-button" key={source.url}
              disabled={!openLink} title={source.url} onClick={() => openLink?.(source.url)}>{source.label}</button>)}
            {message.actions?.map(action => <InlineAction key={action.id} action={action} run={a => run(a, message.id)} />)}
          </div>
        </article>)}
      </div>
    </div>
    {view.status && !(empty && view.status.kind === "empty") && <Status status={view.status} />}
    {feedback}
    <div className="ext-compose-row">
      {!following && <Button className="ext-jump" aria-label="Latest message" onClick={() => setFollowing(true)}>
        <ArrowDown size={15} />
      </Button>}
      {view.attachAction && <InlineAction action={{ ...view.attachAction, icon: view.attachAction.icon ?? "paperclip" }} run={run} />}
      <div className="ext-prompt">
        <textarea ref={input} autoFocus dir="auto" aria-label="Message" placeholder={view.placeholder ?? "Message…"}
          rows={Math.min(5, draft.split("\n").length)} value={draft} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (ignoreKey(e) || e.key !== "Enter" || e.shiftKey) return;
            e.preventDefault();
            if (!e.repeat) send();
          }} />
        {view.stopAction ? <Button aria-label={view.stopAction.label} onClick={() => run(view.stopAction!)}>
          <Square size={14} />
        </Button> : <Button aria-label="Send" disabled={!draft.trim()} onClick={send}><ArrowUp size={16} /></Button>}
      </div>
      {actionsTrigger}
    </div>
    {grip}
  </div>;
}
