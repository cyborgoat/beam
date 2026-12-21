import { MessageScroller } from "@shadcn/react/message-scroller";
import { ArrowDown, Brain, ChevronRight, LoaderCircle, MessageSquareText, Wrench } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { ChatActivity, ChatMessage, ChatView } from "@beam/plugin-sdk";
import { ChatPrompt } from "../components/ChatPrompt";
import type { EditorTab } from "../editorTransfer";
import { SessionTabs } from "./ChatSessions";
import { Button } from "../../ui/controls";
import { AttachmentList, Content } from "../components/Content";
import { InlineAction } from "../components/InlineAction";
import { Status, type Dispatch, type Run } from "../components/ViewTools";

type ChatProps = {
  tab?: EditorTab;
  composerRef?: (node: HTMLFormElement | null) => void;
  actionsTrigger: ReactNode; feedback: ReactNode; grip: ReactNode;
  view: ChatView; run: Run; dispatch: Dispatch; openLink?: (url: string) => void;
};

function Activity({ part }: { part: ChatActivity }) {
  const thinking = part.kind === "thinking";
  const busy = thinking ? part.active : part.state === "pending";
  const Icon = busy ? LoaderCircle : thinking ? Brain : Wrench;
  return <details className="ext-activity" data-kind={part.kind}>
    <summary>
      <Icon size={14} className={busy ? "spin" : undefined} aria-hidden />
      {thinking ? busy ? "Thinking…" : "Thinking" : part.name}
      {!thinking && <small>{{ pending: "Receiving", unavailable: "Not executed", success: "Completed", error: "Failed" }[part.state]}</small>}
      <ChevronRight size={13} aria-hidden />
    </summary>
    {thinking ? <div dir="auto">{part.text}</div> : <>
      <strong>Input</strong><pre>{part.input}</pre>
      {part.output && <><strong>Output</strong><pre>{part.output}</pre></>}
    </>}
  </details>;
}

// Adapted from shadcn AI Elements' Base UI Chat, Message and Prompt Input patterns.
function Message({ message, run, openLink }: Pick<ChatProps, "run" | "openLink"> & { message: ChatMessage }) {
  const user = message.role === "user";
  return <MessageScroller.Item messageId={message.id} scrollAnchor={user} data-role={message.role}>
    <article aria-label={message.author ?? (user ? "You" : message.role)}>
      {(message.author || message.role === "system") && <strong>{message.author ?? "System"}</strong>}
      {message.activity?.map((part, index) => <Activity key={index} part={part} />)}
      <Content view={message} openLink={openLink} />
      {message.attachments && <AttachmentList attachments={message.attachments} onAction={a => run(a, message.id)} />}
      <div className="ext-inline-actions">
        {message.sources?.map(source => <button className="text-button" key={source.url}
          disabled={!openLink} title={source.url} onClick={() => openLink?.(source.url)}>{source.label}</button>)}
        {message.actions?.map(action => <InlineAction key={action.id} action={action} run={a => run(a, message.id)} />)}
      </div>
    </article>
  </MessageScroller.Item>;
}

export default function ChatBody(props: ChatProps) {
  const { view, run, openLink, feedback, grip } = props;
  const [drafts] = useState(() => new Map<string, string>());
  const activeId = view.sessions?.activeId ?? view.navigationKey;
  const incoming = props.tab?.draft;
  useEffect(() => {
    if (props.tab && incoming?.sessionId === activeId) props.tab.draft = undefined;
  }, [props.tab, incoming, activeId]);
  useEffect(() => {
    const open = new Set(view.sessions?.items.filter(item => item.state === "open").map(item => item.id));
    for (const id of drafts.keys()) if (!open.has(id)) drafts.delete(id);
  }, [drafts, view.sessions]);
  const empty = !view.messages.length;
  const welcome = empty && (!view.status || view.status.kind === "empty");
  return <div className="ext-chat">
    {view.sessions && <SessionTabs sessions={view.sessions} run={run} />}
    <MessageScroller.Provider key={"thread:" + activeId} autoScroll scrollPreviousItemPeek={24}>
      <MessageScroller.Root className="ext-thread">
        <MessageScroller.Viewport className="ext-scroll" aria-label="Conversation">
          <MessageScroller.Content className="ext-messages" data-empty={welcome || undefined}>
            {welcome && <div className="ext-welcome">
              <MessageSquareText size={26} strokeWidth={1.6} aria-hidden="true" />
              <strong>{view.status?.message ?? "Start a conversation"}</strong>
              <span>Enter to send · Shift + Enter for a new line</span>
            </div>}
            {view.messages.map(message => <Message key={message.id} message={message} run={run} openLink={openLink} />)}
            {view.status && !welcome && <Status status={view.status} />}
          </MessageScroller.Content>
        </MessageScroller.Viewport>
        <MessageScroller.Button className="ext-jump" aria-label="Latest message" render={<Button />}>
          <ArrowDown size={15} />
        </MessageScroller.Button>
      </MessageScroller.Root>
    </MessageScroller.Provider>
    {feedback}
    <ChatPrompt key={"prompt:" + activeId} composerRef={props.composerRef} drafts={drafts}
      initialDraft={incoming?.sessionId === activeId ? incoming?.text : undefined}
      view={view} run={run} dispatch={props.dispatch} actionsTrigger={props.actionsTrigger} />
    {grip}
  </div>;
}
