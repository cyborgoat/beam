import { MessageScroller } from "@shadcn/react/message-scroller";
import { PluginIcon } from "../../PluginIcon";
import { ArrowUpRight, Check, CircleAlert, ArrowDown, Brain, ChevronRight, LoaderCircle, MessageSquareText, Wrench } from "lucide-react";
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
      {!thinking && <small>{{ pending: "Working…", unavailable: "Not executed", success: "Completed", error: "Failed" }[part.state]}</small>}
      <ChevronRight size={13} aria-hidden />
    </summary>
    {thinking ? <div dir="auto">{part.text}</div> : <>
      {part.input && <><strong>Input</strong><pre>{part.input}</pre></>}
      {part.output && <><strong>Output</strong><pre>{part.output}</pre></>}
    </>}
  </details>;
}

function ChatActivityGroup({message}: {message: ChatMessage}) {
  const parts = message.activity?.map((part, index) => <Activity key={index} part={part} />);
  if (!message.activityLabel) return parts;
  const pending = message.activity?.some(p => p.kind === "tool" && p.state === "pending");
  const issue = message.activity?.some(p => p.kind === "tool" && (p.state === "error" || p.state === "unavailable"));
  const Icon = pending ? Wrench : issue ? CircleAlert : Check;
  return <details className="ext-activity ext-activity-group">
    <summary><Icon size={14} aria-hidden />
      {message.activityLabel}<ChevronRight size={13} aria-hidden />
    </summary>
    {parts}
  </details>;
}

function DestinationCards({message, run}: {message: ChatMessage; run: Run}) {
  return message.actions?.map(action => {
    const card = action.card;
    if (!card) return null;
    return <button key={action.id} type="button" className="ext-destination"
      aria-label={action.label + " · " + card.subtitle} title={card.subtitle}
      onClick={event => { event.stopPropagation(); if (event.detail <= 1) run(action, message.id); }}>
      <PluginIcon pluginId={card.pluginId} icon={action.icon ?? "arrow-up-right"}/>
      <span><strong>{card.title}</strong><small>{card.subtitle}</small></span>
      <span>Open <ArrowUpRight size={14} aria-hidden /></span>
    </button>;
  });
}

// Adapted from shadcn AI Elements' Base UI Chat, Message and Prompt Input patterns.
function Message({ message, run, openLink }: Pick<ChatProps, "run" | "openLink"> & { message: ChatMessage }) {
  const user = message.role === "user";
  return <MessageScroller.Item messageId={message.id} scrollAnchor={user} data-role={message.role}>
    <article aria-label={message.author ?? (user ? "You" : message.role)}>
      {(message.author || message.role === "system") && <strong>{message.author ?? "System"}</strong>}
      {!message.activityLabel && <ChatActivityGroup message={message} />}
      <Content view={message} openLink={openLink} />
      {message.attachments && <AttachmentList attachments={message.attachments} onAction={a => run(a, message.id)} />}
      <DestinationCards message={message} run={run}/>
      <div className={message.activityLabel ? "ext-activity-footer" : "ext-inline-actions"}>
        {message.activityLabel && <ChatActivityGroup message={message}/>}
        {message.sources?.map(source => <button className="text-button" key={source.url}
          disabled={!openLink} title={source.url} onClick={() => openLink?.(source.url)}>{source.label}</button>)}
        {message.actions?.filter(action => !action.card).map(action => <InlineAction key={action.id} action={action} run={a => run(a, message.id)} />)}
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
  const toolProgress = view.status?.kind === "loading" && view.stopAction && view.messages.at(-1)?.activityLabel;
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
            {view.status && !welcome && !toolProgress && <Status status={view.status} />}
          </MessageScroller.Content>
        </MessageScroller.Viewport>
        <MessageScroller.Button className="ext-jump" aria-label="Latest message" render={<Button />}>
          <ArrowDown size={15} />
        </MessageScroller.Button>
      </MessageScroller.Root>
    </MessageScroller.Provider>
    {toolProgress && view.status && <Status status={view.status} />}
    {feedback}
    <ChatPrompt key={"prompt:" + activeId} composerRef={props.composerRef} drafts={drafts}
      initialDraft={incoming?.sessionId === activeId ? incoming?.text : undefined}
      view={view} run={run} dispatch={props.dispatch} actionsTrigger={props.actionsTrigger} />
    {grip}
  </div>;
}
