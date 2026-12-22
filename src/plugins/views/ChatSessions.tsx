import { Popover } from "@base-ui/react/popover";
import type { Drafts } from "../../ai/chatDraft";
import type { ActionItem, ChatSessions } from "@beam/plugin-sdk";
import { Archive, ArchiveRestore, Check, History as HistoryIcon, LoaderCircle, Pencil, Trash2, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { ConfirmDialog, Input, MenuItem, OverflowMenu } from "../../ui/controls";
import type { Dispatch, Run } from "../components/ViewTools";

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

type ChatItem = ChatSessions["items"][number];

export function History({ sessions, dispatch, sidebarDrafts }: {
  sessions: ChatSessions; dispatch: Dispatch; sidebarDrafts?: Drafts;
}) {
  const [open, setOpen] = useState(false);
  const [archived, setArchived] = useState(false);
  const [edit, setEdit] = useState<{ item: ChatItem; action: ActionItem }>();
  const [title, setTitle] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = open ? sessions.items.filter(item => (item.updatedAt || sidebarDrafts) && (item.state === "archived") === archived)
    .sort((a, b) => b.updatedAt - a.updatedAt) : [];
  const rename = sessions.rename;
  const move = archived ? sessions.restore : sessions.archive;
  const Move = archived ? ArchiveRestore : Archive;
  const renaming = !!edit && edit.action.id === sessions.rename?.id;
  function choose(action: ActionItem, item: ChatItem) {
    setOpen(false);
    if (action === sessions.rename || action.confirmation || action === sessions.delete) {
      setTitle(item.title);
      setEdit({ action, item });
    } else {
      dispatch({ type: "action", actionId: action.id, itemId: item.id, payload: action.payload });
    }
  }
  function confirm() {
    if (!edit || (renaming && !title.trim())) return;
    dispatch({ type: "action", actionId: edit.action.id, itemId: edit.item.id,
      payload: renaming ? title.trim() : edit.action.payload, confirmed: true });
    setEdit(undefined);
  }
  return <>
    <Popover.Root open={open} onOpenChange={next => {
      if (next && sidebarDrafts) dispatch({ type: "action", actionId: "history" });
      setOpen(next);
    }}>
      <Popover.Trigger ref={trigger} className="icon-button ext-history-trigger" aria-label="Chat history" title="Chat history">
        <HistoryIcon size={15} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" side="bottom" sideOffset={5} className="ext-chat-position">
          <Popover.Popup className="ext-chat-popover ext-chat-history">
            <Popover.Title>Chat history</Popover.Title>
            <div className="ext-history-filters">
              <button aria-pressed={!archived} onClick={() => setArchived(false)}>Recent</button>
              <button aria-pressed={archived} onClick={() => setArchived(true)}>Archived</button>
            </div>
            <div className="ext-history-list" key={String(archived)}>
              {!items.length && <p>{archived ? "No archived chats" : "No saved chats yet"}</p>}
              {items.map(item => <div key={item.id} className="ext-history-row">
                <button className="ext-history-open" title={item.title}
                  onClick={() => choose(archived ? sessions.restore : sessions.select, item)}>
                  <span dir="auto">{(!item.updatedAt && sidebarDrafts?.get(item.id)?.text.trim()) || item.title}</span>
                  <small>{archived ? "Restore · " : ""}{item.updatedAt ? date.format(item.updatedAt) : "Unsent"}</small>
                </button>
                {item.busy && <LoaderCircle size={13} className="spin" aria-label="Generating" />}
                {item.id === sessions.activeId && <Check size={14} aria-label="Current chat" />}
                {!!item.updatedAt && <OverflowMenu label={"Manage chat “" + item.title + "”"}>
                  {rename && <MenuItem onClick={() => choose(rename, item)}>
                    <Pencil size={14} /> Rename
                  </MenuItem>}
                  <MenuItem onClick={() => choose(move, item)}>
                    <Move size={14} /> {archived ? "Restore" : "Archive"}
                  </MenuItem>
                  <MenuItem className="danger" onClick={() => choose(sessions.delete, item)}>
                    <Trash2 size={14} /> Delete
                  </MenuItem>
                </OverflowMenu>}
              </div>)}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
    {edit && <ConfirmDialog
      title={renaming ? "Rename chat" : edit.action.confirmation?.title ?? "Delete chat?"}
      description={renaming ? "Choose a title for this conversation."
        : "“" + edit.item.title + "” — " + (edit.action.confirmation?.description ?? "This cannot be undone.")}
      neutral={renaming} confirmLabel={renaming ? "Save" : edit.action.confirmation?.confirmLabel ?? "Delete"}
      initialFocus={renaming ? input : undefined} returnFocus={trigger}
      confirmDisabled={renaming && (!title.trim() || title.trim() === edit.item.title)}
      onCancel={() => setEdit(undefined)} onConfirm={confirm}>
      {renaming && <Input ref={input} className="ext-history-title" aria-label="Chat title"
        maxLength={100} value={title} onChange={event => setTitle(event.target.value)}
        onFocus={event => event.currentTarget.select()} />}
    </ConfirmDialog>}
  </>;
}

export function SessionTabs({ sessions, run, dispatch }: { sessions: ChatSessions; run: Run; dispatch: Dispatch }) {
  const current = useRef<HTMLDivElement>(null);
  const tabs = sessions.items.filter(item => item.state === "open");
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sessions.activeId, tabs.length]);

  return <div className="ext-session-bar">
    <nav className="ext-session-tabs" aria-label="Open chats" onWheel={event => {
      if (!event.deltaX && !event.shiftKey) event.currentTarget.scrollLeft += event.deltaY;
    }}>
      {tabs.map(item => {
        const selected = item.id === sessions.activeId;
        return <div className="ext-session-tab" key={item.id} ref={selected ? current : undefined}
          data-current={selected || undefined}>
          <button aria-current={selected || undefined} title={item.title}
            onClick={() => run(sessions.select, item.id)}>
            {item.busy && <LoaderCircle size={12} className="spin" />}
            <span dir="auto">{item.title}</span>
          </button>
          {(tabs.length > 1 || !!item.updatedAt) && <button title={sessions.close.label}
            aria-label={sessions.close.label + " " + item.title} onClick={() => run(sessions.close, item.id)}>
            <X size={12} />
          </button>}
        </div>;
      })}
    </nav>
    <History sessions={sessions} dispatch={dispatch} />
  </div>;
}
