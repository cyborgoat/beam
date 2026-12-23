import { Popover } from "@base-ui/react/popover";
import type { ActionPanelEntry } from "../../ActionPanel";
import type { Drafts } from "../../ai/chatDraft";
import type { ActionItem, ChatSessions } from "@beam/plugin-sdk";
import { Archive, ArchiveRestore, Check, ExternalLink, History as HistoryIcon, LoaderCircle, Pencil, Settings, SquarePen, Trash2, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ConfirmDialog, Input, MenuItem, OverflowMenu } from "../../ui/controls";
import type { Dispatch, Run } from "../components/ViewTools";

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export type ChatMenu = "actions" | "history" | null;

export function beamChatActions({ sessions, drafts, dispatch, setMenu, detach, settings }: {
  sessions?: ChatSessions; drafts: Drafts; dispatch: Dispatch; setMenu: (menu: ChatMenu) => void;
  detach?: () => void; settings: () => void;
}): ActionPanelEntry[] {
  const entries: ActionPanelEntry[] = [{
    id: "new", label: "New Chat", icon: SquarePen, group: 0,
    run: () => {
      setMenu(null);
      // Only the host knows which blank conversations already have unsent drafts.
      const blank = sessions?.items.find(item => !item.updatedAt && !drafts.has(item.id));
      dispatch({ type: "action", actionId: blank ? "select" : "new", itemId: blank?.id ?? sessions?.activeId });
    },
  }];
  if (sessions) entries.push({
    id: "history", label: "Chat History", icon: HistoryIcon, group: 0,
    run: () => {
      dispatch({ type: "action", actionId: "history" });
      setMenu("history");
    },
  });
  if (detach) entries.push({
    id: "detach", label: "Open in Separate Window", icon: ExternalLink, group: 1, keybinding: "mod+shift+Enter",
    run: () => { setMenu(null); detach(); },
  });
  entries.push({
    id: "settings", label: "Beam AI Settings…", icon: Settings, group: 2,
    run: () => { setMenu(null); settings(); },
  });
  return entries;
}

type ChatItem = ChatSessions["items"][number];

export function History({ sessions, dispatch, inlineDrafts, anchor, open, onClose }: {
  sessions: ChatSessions; dispatch: Dispatch; inlineDrafts?: Drafts;
  anchor: RefObject<HTMLButtonElement | null>; open: boolean; onClose: () => void;
}) {
  const [archived, setArchived] = useState(false);
  const [edit, setEdit] = useState<{ item: ChatItem; action: ActionItem }>();
  const [title, setTitle] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const items = open ? sessions.items.filter(item => (item.updatedAt || inlineDrafts?.has(item.id)) && (item.state === "archived") === archived)
    .sort((a, b) => b.updatedAt - a.updatedAt) : [];
  const rename = sessions.rename;
  const move = archived ? sessions.restore : sessions.archive;
  const Move = archived ? ArchiveRestore : Archive;
  const renaming = !!edit && edit.action.id === sessions.rename?.id;
  function choose(action: ActionItem, item: ChatItem) {
    onClose();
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
    <Popover.Root open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} align="end" side="bottom" sideOffset={5} className="ext-chat-position">
          <Popover.Popup finalFocus={anchor} className="ext-chat-popover ext-chat-history">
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
                  <span dir="auto">{(!item.updatedAt && inlineDrafts?.get(item.id)?.text.trim()) || item.title}</span>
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
      initialFocus={renaming ? input : undefined} returnFocus={anchor}
      confirmDisabled={renaming && (!title.trim() || title.trim() === edit.item.title)}
      onCancel={() => setEdit(undefined)} onConfirm={confirm}>
      {renaming && <Input ref={input} className="ext-history-title" aria-label="Chat title"
        maxLength={100} value={title} onChange={event => setTitle(event.target.value)}
        onFocus={event => event.currentTarget.select()} />}
    </ConfirmDialog>}
  </>;
}

export function SessionTabs({ sessions, run }: { sessions: ChatSessions; run: Run }) {
  const current = useRef<HTMLDivElement>(null);
  const tabs = sessions.items.filter(item => item.state === "open");
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sessions.activeId, tabs.length]);

  if (tabs.length === 0 || (tabs.length === 1 && !tabs[0].updatedAt)) return null;
  return <nav className="ext-session-tabs" aria-label="Open chats" onWheel={event => {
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
        <button title={sessions.close.label}
          aria-label={sessions.close.label + " " + item.title} onClick={() => run(sessions.close, item.id)}>
          <X size={12} />
        </button>
      </div>;
    })}
  </nav>;
}
