import { FilePreview } from "../components/FilePreview";
import { t, label as uiLabel } from "../../i18n.ts";
import { commands, type PageLink } from "../../bindings";
import { MessageScroller, useMessageScroller } from "@shadcn/react/message-scroller";
import { PluginIcon } from "../../PluginIcon";
import { Copy, Pencil, RotateCcw, Undo2, ArrowUpRight, Check, CircleAlert, ArrowDown, Brain, ChevronRight, Clock3, ListTree, LoaderCircle, MessageSquareText, Globe, Files, FileText, ArrowRight, ScanText, RefreshCw, PenLine, Search, Wrench } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useChatFontSize } from "../../ai/chatFontSize";
import { ScopePrompt } from "../../ai/ScopePrompt";
import type { ToolRun } from "../../ai/broker";
import { activeStage, chatIndicators, formatElapsed, groupActivity, type ActiveStage, type ActivityGroup, type ChatProgress } from "./chatActivity";
import type { ChatMessage, ChatView } from "@beam/plugin-sdk";
import type { Drafts } from "../../ai/chatDraft";
import { FileChips, ImageChips, MentionText, type AiComposer } from "../components/ChatContext";
import { useHistoryProtection } from "../../ai/history";
import { ChatPrompt } from "../components/ChatPrompt";
import type { EditorTab } from "../editorTransfer";
import { SessionTabs, History, type HistorySidebar } from "./ChatSessions";
import { Button } from "../../ui/controls";
import { AttachmentList, Content } from "../components/Content";
import { InlineAction } from "../components/InlineAction";
import { Status, type Dispatch, type Run } from "../components/ViewTools";

type ChatProps = {
  tab?: EditorTab;
  sidebar?: HistorySidebar;
  toolRun?: ToolRun;
  drafts: Drafts;
  initialPrompt?: string;
  ai?: AiComposer;
  lockButton?: ReactNode; feedback: ReactNode; grip: ReactNode;
  view: ChatView; run: Run; dispatch: Dispatch; openLink?: (url: string) => void;
};

function LiveProgress({ stage, operation }: { stage: ActiveStage; operation?: ChatView["operation"] }) {
  const [mounted] = useState(Date.now);
  const [, tick] = useState(0);
  const paused = stage.paused || operation?.phase === "approval";
  useEffect(() => {
    if (paused) return;
    const interval = window.setInterval(() => tick(n => n + 1), 1000);
    return () => window.clearInterval(interval);
  }, [paused]);
  const { run } = stage;
  const elapsed = run ? (run.pausedAt ?? performance.now()) - run.startedAt :
    Date.now() - (operation?.startedAt ?? mounted);
  const Icon = paused ? Clock3 : run ? (stage.label === t("Searching the web…") ? Search : Wrench)
    : operation ? { history: FileText, files: Files, check: ScanText, adjust: RefreshCw, step: Wrench, recover: RefreshCw,
      continue: ArrowRight, pages: Globe, approval: Clock3 }[operation.phase]
    : stage.label === "Thinking…" ? Brain : stage.label === "Writing response…" ? PenLine : LoaderCircle;
  const label = uiLabel(stage.label);
  return <div className="ext-live-progress">
    <Icon size={14} aria-hidden className={paused ? undefined : Icon === LoaderCircle ? "spin" : "ext-working"}/>
    <span role="status" title={label} className={paused ? "ext-approval" : "ext-shimmer"}>{label}</span>
    {!!operation?.total && operation.total > 1 && <small>{operation.current
      ? t("{0} of {1}", operation.current, operation.total) : t("{0} pages", operation.total)}</small>}
    {!run?.question && (!paused || run) && <span className="ext-tool-elapsed" role="timer" aria-label={t("Elapsed time")} aria-live="off">
      {formatElapsed(elapsed)}
    </span>}
  </div>;
}

function Activity({ group, stage }: { group: ActivityGroup; stage?: ActiveStage }) {
  const thinking = group.kind === "thinking";
  const busy = !stage?.paused && (thinking ? group.active : group.pending > 0);
  const issue = !thinking && group.failed > 0;
  const Icon = thinking ? Brain : busy ? LoaderCircle : issue ? CircleAlert : group.pending ? Wrench : Check;
  const label = thinking ? t("Thinking") : group.name;
  const heading = <>
    <Icon size={13} className={busy ? thinking ? "ext-working" : "spin" : undefined} aria-hidden />
    <span>{label}</span>
    {thinking && group.stages.length > 1 && <small>{t("{0} stages", group.stages.length)}</small>}
    {!thinking && group.count > 1 && <small>×{group.count}</small>}
    {issue && <small className="ext-activity-issue">{group.failed} {t("skipped or failed")}</small>}
    {!thinking && busy && <span className="sr-only">{t("Working")}</span>}
  </>;
  if (!thinking && !group.details.some(call => call.input || call.output)) {
    return <div className="ext-activity-line">{heading}</div>;
  }
  return <details className="ext-activity">
    <summary>{heading}<ChevronRight size={13} aria-hidden /></summary>
    <div className="ext-activity-detail" dir="auto">
      {thinking ? group.stages.map(({ text, after }, index) => (
        <div key={index} className="ext-thinking-stage">
          {(after || group.stages.length > 1) && <strong data-active={busy && index === group.stages.length - 1 || undefined}>
            {index + 1} · {after ? t("After {0}", uiLabel(after)) : index ? t("Planning the next step") : t("Initial analysis")}
          </strong>}
          {text}
        </div>
      )) : group.details.map((call, index) => (
        <div key={index}>
          {call.state !== "success" && <strong>
            {{ pending: stage?.paused ? t("Awaiting approval") : t("Working…"), unavailable: t("Not executed"), error: t("Failed") }[call.state]}
          </strong>}
          {call.input && <><strong>{t("Input")}</strong><pre>{call.input}</pre></>}
          {call.output && <>{call.input && <strong>{t("Output")}</strong>}<pre>{call.output}</pre></>}
        </div>
      ))}
    </div>
  </details>;
}

function ChatActivityGroup({ message, progress, ai }: { message: ChatMessage; progress?: ChatProgress; ai?: boolean }) {
  const all = groupActivity(message.activity ?? []);
  if (ai) for (const group of all) {
    if (group.kind !== "tool") continue;
    const search = group.name === "Web Search";
    const page = group.name === "Read webpage";
    group.name = uiLabel(group.name);
    if (search || page) {
      group.details = group.details.map(call => {
        if (!call.output) return call;
        if (call.state === "error" || search && call.output === "No results")
          return { ...call, output: uiLabel(call.output) };
        const count = search && /^(\d+) results?$/.exec(call.output)?.[1];
        return count ? { ...call, output: count === "1" ? t("1 result") : t("{0} results", count) } : call;
      });
    }
  }
  // A summary remains accessible in one click after the tool group closes.
  const thought = ai && all.find(item => item.kind === "thinking");
  const stage = progress && activeStage(all, progress);
  const thinking = thought && <Activity group={thought} stage={stage} />;
  const groups = thought ? all.filter(item => item !== thought) : all;
  const rows = groups.map(group => <Activity key={group.kind === "thinking" ? "thinking" : "tool:" + group.name} group={group} stage={stage} />);
  if (!message.activityLabel) return <>{thinking}{rows}</>;
  const pending = groups.some(group => group.kind === "tool" && group.pending);
  const issue = groups.some(group => group.kind === "tool" && group.failed);
  const Icon = stage ? ListTree : pending ? Wrench : issue ? CircleAlert : Check;
  // React changes the native disclosure only on entry/exit. A manual toggle
  // survives token updates for the rest of this turn.
  return <>{thinking}<details className="ext-activity ext-activity-group" open={!!stage}>
    <summary>
      <Icon size={14} aria-hidden />
      {stage ? t("Activity") : message.activityLabel}
      <ChevronRight size={13} aria-hidden />
    </summary>
    <div className="ext-activity-list">
      {rows}
    </div>
  </details></>;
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
      <span>{t("Open")} <ArrowUpRight size={14} aria-hidden /></span>
    </button>;
  });
}

// Only the native chat supplies captured navigation alongside its sources.
function openSource(url: string) {
  void commands.openSource(url).catch(() => {});
}

function SearchSources({ sources }: { sources: NonNullable<ChatMessage["sources"]> }) {
  const [expanded, setExpanded] = useState(false);
  const cards = sources.map(({ label, url }, i) => {
    let host: string;
    try { host = new URL(url).hostname.replace(/^www\./, ""); }
    catch { return null; }
    return <button type="button" key={url} title={label + "\n" + url} onClick={() => openSource(url)}>
      <small><span>{i + 1}</span>{host}<ArrowUpRight size={12} aria-hidden/></small>
      <span dir="auto">{label}</span>
    </button>;
  });
  return <section className="ai-citations" aria-label={t("Sources")}>
    <div>{cards.slice(0, 3)}</div>
    {cards.length > 3 && <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{expanded ? t("Show less") : t("Show {0} more sources", cards.length - 3)}</summary>
      <div>{cards.slice(3)}</div>
    </details>}
  </section>;
}

function PageSource({ source, enabled, follow }: {
  source: { label: string; url: string; links?: PageLink[] };
  enabled: boolean;
  follow: (index: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return <div className="ai-page">
    <button type="button" className="ai-page-source" title={source.url} onClick={() => openSource(source.url)}>
      <ArrowUpRight size={13}/><span dir="auto">{source.label}</span>
    </button>
    {!!source.links?.length && <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{source.links.length} {source.links.length === 1 ? "link" : "links"}</summary>
      <div className="ai-page-links">
        {expanded && source.links.map((link, index) => <div key={link.url}>
          <button type="button" title={link.url} onClick={() => openSource(link.url)}>
            <ArrowUpRight size={13}/><span dir="auto">{link.label}</span><small>{new URL(link.url).hostname}</small>
          </button>
          <button type="button" className="text-button" disabled={!enabled}
            aria-label={t("Read {0} in chat", link.label)} onClick={() => follow(index)}>{t("Read in chat")}</button>
        </div>)}
      </div>
    </details>}
  </div>;
}

// Adapted from shadcn AI Elements' Base UI Chat, Message and Prompt Input patterns.
type MessageProps = Pick<ChatProps, "run" | "openLink" | "dispatch" | "ai"> & {
  message: ChatMessage;
  anchor: boolean;
  editable: boolean;
  retry: boolean | "task";
  progress?: ChatProgress;
};

function Message({ message, run, openLink, dispatch, ai, anchor, editable, retry, progress }: MessageProps) {
  const user = message.role === "user";
  const citations = ai && message.role === "assistant" && message.sources?.length ? message.sources : undefined;
  // Generic plugin chats can request a summary below the response.
  const footerActivity = !ai && !!message.activityLabel;
  return <MessageScroller.Item messageId={message.id} scrollAnchor={anchor && !ai} data-role={message.role}
    data-turn-anchor={anchor && ai ? true : undefined}>
    <article aria-label={message.author ?? (user ? t("You") : message.role)}>
      {(message.author || message.role === "system") && <strong>{message.author ?? t("System")}</strong>}
      {!footerActivity && <ChatActivityGroup message={message} progress={progress} ai={!!ai}/>}
      {ai && user && !!message.images?.length && <ImageChips images={message.images} preview={index =>
        dispatch({ type: "action", actionId: "chat.previewImage", itemId: message.id, payload: index })} />}
      {user && message.mentions?.length
        ? <div className="ext-detail-body ext-mentioned"><MentionText text={message.body ?? ""} mentions={message.mentions} /></div>
        : <Content view={message} citations={citations} openLink={citations ? openSource : openLink} />}
      {citations && <SearchSources sources={citations}/>}
      {!!message.textFiles?.length && <FileChips files={message.textFiles} preview={index =>
        dispatch({ type: "action", actionId: "chat.preview", itemId: message.id, payload: index })} />}
      {message.attachments && <AttachmentList attachments={message.attachments} onAction={a => run(a, message.id)} />}
      {message.notice && <small className="ext-chat-notice">{ai ? uiLabel(message.notice) : message.notice}</small>}
      <DestinationCards message={message} run={run}/>
      <div className={footerActivity ? "ext-activity-footer" : "ext-inline-actions"}>
        {footerActivity && <ChatActivityGroup message={message}/>}
        {!citations && message.sources?.map((source, page) => ai && user
          ? <PageSource key={source.url} source={source} enabled={editable}
              follow={index => dispatch({ type: "action", actionId: "chat.follow", itemId: message.id, payload: [page, index] })}/>
          : <button className="text-button" key={source.url}
          disabled={!openLink} title={source.url} onClick={() => openLink?.(source.url)}>{source.label}</button>)}
        {message.actions?.filter(action => !action.card).map(action => <InlineAction key={action.id} action={ai ? { ...action, label: uiLabel(action.label) } : action} run={a => run(a, message.id)} />)}
      </div>
    </article>
    {user && editable && <div className="ext-prompt-actions">
      {message.body && <button className="icon-button" title={t("Copy prompt")} aria-label={t("Copy prompt")}
        onClick={() => dispatch({ type: "action", actionId: "copy", itemId: message.id })}><Copy size={13}/></button>}
      <button className="icon-button" title={t("Edit in a new chat")} aria-label={t("Edit in a new chat")}
        onClick={() => dispatch({ type: "action", actionId: "chat.branch", itemId: message.id })}><Pencil size={13}/></button>
      {retry === "task" && <button className="text-button" onClick={() =>
        dispatch({ type: "action", actionId: "chat.resumeTask", itemId: message.id })}>{t("Resume task")}</button>}
      {retry && <button className="text-button" title={retry === "task" ? t("Retry response without running tools") : t("Retry")}
        onClick={() => dispatch({ type: "action", actionId: "chat.retry", itemId: message.id })}><RotateCcw size={12}/> {t("Retry")}</button>}
    </div>}
  </MessageScroller.Item>;
}

// Reserve the lower half of the transcript for the next turn. As the reply
// grows into that space the scroller can follow it normally, or pause on user scroll.
function FollowTurn({ content, promptId, drafting, busy }: {
  content: RefObject<HTMLDivElement | null>; promptId?: string; drafting: boolean; busy: boolean;
}) {
  const { scrollToEnd } = useMessageScroller();
  const initialPrompt = useRef(busy ? undefined : promptId);
  const followPrompt = promptId !== initialPrompt.current;
  useLayoutEffect(() => {
    const log = content.current;
    const viewport = log?.parentElement;
    if (!log || !viewport || (!drafting && !followPrompt)) return;
    const anchor = log.querySelector(":scope > [data-turn-anchor]");
    if (!anchor) return;
    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      const start = (drafting ? rect.bottom : rect.top) - log.getBoundingClientRect().top;
      const half = viewport.clientHeight / 2;
      log.style.minHeight = start > half ? Math.round(start + half) + "px" : "";
    };
    measure();
    scrollToEnd();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => { observer.disconnect(); log.style.minHeight = ""; };
  }, [content, promptId, drafting, followPrompt, scrollToEnd]);
  return null;
}

export default function ChatBody(props: ChatProps) {
  const fontSize = useChatFontSize();
  const { view, run, openLink, feedback, grip } = props;
  const { drafts } = props;
  const setDirtyId = useHistoryProtection(props.ai ? view.sessions : undefined, drafts);
  const activeId = view.sessions?.activeId ?? view.navigationKey;
  const content = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const drafting = composing && !view.stopAction;
  const incoming = props.tab?.draft;
  // Apply launcher text once, without bringing it back on session switches.
  const [launchDraft, setLaunchDraft] = useState(() => props.initialPrompt ? { text: props.initialPrompt } : undefined);
  useEffect(() => { if (launchDraft) setLaunchDraft(undefined); }, [launchDraft]);
  const [notice, setNotice] = useState<{ id: string; text: string }>();
  const undo = !view.stopAction && activeId && props.ai?.session.current?.undoAction(activeId);
  useEffect(() => {
    if (props.ai && view.branchDraft && activeId) props.dispatch({ type: "action", actionId: "chat.draftReceived", itemId: activeId });
  }, [activeId, view.branchDraft]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (props.tab && incoming && incoming.sessionId === activeId) props.tab.draft = undefined;
  }, [props.tab, incoming, activeId]);
  useEffect(() => {
    if (!view.sessions) return;
    const open = new Set(view.sessions.items.filter(item => item.state === "open").map(item => item.id));
    for (const id of drafts.keys()) if (!open.has(id)) drafts.delete(id);
  }, [drafts, view.sessions]);
  const empty = !view.messages.length;
  const last = view.messages.at(-1);
  // Replacing the waiting row with a reply can leave the item count unchanged.
  // The scroller then looks for the first unhandled anchor, including history.
  let anchorIndex = view.messages.length - 1;
  while (anchorIndex >= 0 && view.messages[anchorIndex].role !== "user") anchorIndex--;
  const promptId = view.messages[anchorIndex]?.id;
  useLayoutEffect(() => setComposing(false), [activeId, promptId]);
  const { status, progress } = chatIndicators(view, !!props.ai, props.toolRun);
  const pinned = !props.ai && status?.kind === "loading" && view.stopAction && last?.activityLabel;
  const stage = progress && activeStage(groupActivity(last?.activity ?? []), progress);
  const welcome = empty && (!view.status || view.status.kind === "empty");
  const sidebar = props.sidebar;
  return <>
  {sidebar?.open && view.sessions && <>
    {sidebar.compact && <button className="ext-history-backdrop" aria-label={t("Toggle sidebar")} onClick={sidebar.close} />}
    <History sidebar open sessions={view.sessions} dispatch={props.dispatch} anchor={sidebar.anchor}
      inlineDrafts={drafts} aiDrafts={drafts} onClose={sidebar.close} />
  </>}
  <div className="ext-chat" data-ai={props.ai ? true : undefined}
    style={props.ai ? { "--ai-chat-size": fontSize + "px" } as CSSProperties : undefined} onKeyDown={event => {
    if (!stage?.run?.question || event.key !== "Escape" || event.nativeEvent.isComposing || !view.stopAction) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) run(view.stopAction);
  }}>
    {props.ai && view.imagePreview && <FilePreview file={view.imagePreview}
      close={() => props.dispatch({ type: "action", actionId: "chat.previewImage" })} />}
    {view.textPreview && <FilePreview file={view.textPreview}
      close={() => props.dispatch({ type: "action", actionId: "chat.preview" })} />}
    {view.sessions && !props.ai && <SessionTabs sessions={view.sessions} run={run} />}
    <MessageScroller.Provider key={"thread:" + activeId} autoScroll scrollEdgeThreshold={36} scrollPreviousItemPeek={24}>
      <MessageScroller.Root className="ext-thread">
        <MessageScroller.Viewport className="ext-scroll" aria-label={t("Conversation")}>
          <MessageScroller.Content ref={content} className="ext-messages" data-empty={welcome || undefined}>
            {welcome && <div className="ext-welcome">
              <MessageSquareText size={26} strokeWidth={1.6} aria-hidden="true" />
              <strong>{view.status?.message ?? t("Start a conversation")}</strong>
              <span>{props.ai?.pluginId ? t("@ for saved items and tools") : props.ai ? t("@ for tools · Enter to send") : t("Enter to send · Shift + Enter for a new line")}</span>
            </div>}
            {view.messages.map((message, index) => <Message key={message.id} message={message} run={run}
              ai={props.ai} anchor={drafting ? message === last : index === anchorIndex}
              progress={message === last && message.role === "assistant" ? progress : undefined}
              editable={!!props.ai && !view.stopAction} retry={view.retryId === message.id && (view.resumeTask ? "task" : true)} openLink={openLink} dispatch={props.dispatch} />)}
            {undo && <button type="button" className="text-button ext-undo" onClick={async () => {
              const text = await undo.run();
              if (text && activeId) setNotice({ id: activeId, text });
            }}><Undo2 size={13}/>{undo.label}</button>}
            {notice && notice.id === activeId && <div role="status" className="ext-status">{notice.text}</div>}
            {status && !welcome && !pinned && <Status status={props.ai ? { ...status, message: uiLabel(status.message) } : status} />}
          </MessageScroller.Content>
        </MessageScroller.Viewport>
        {props.ai && <FollowTurn content={content} promptId={promptId} drafting={drafting} busy={!!view.stopAction} />}
        <MessageScroller.Button className="ext-jump" aria-label={t("Latest message")} render={<Button />}>
          <ArrowDown size={13} /> {t("Latest")} </MessageScroller.Button>
      </MessageScroller.Root>
    </MessageScroller.Provider>
    {pinned && status && <Status status={props.ai ? { ...status, message: uiLabel(status.message) } : status} />}
    {feedback}
    {stage && <LiveProgress key={JSON.stringify([activeId, stage.label])} stage={stage} operation={view.operation}/>}
    {stage?.run?.question && <ScopePrompt key={activeId} question={stage.run.question}
      autoFocus={!activeId || !drafts.has(activeId)} />}
    <ChatPrompt onDirty={setDirtyId} onCompose={props.ai ? setComposing : undefined} key={"prompt:" + activeId} drafts={drafts}
      ai={props.ai} initialDraft={props.ai && view.branchDraft || (incoming && incoming.sessionId === activeId ? incoming.content : launchDraft)}
      view={view} run={run} dispatch={props.dispatch} lockButton={props.lockButton} />
    {grip}
  </div>
  </>;
}
