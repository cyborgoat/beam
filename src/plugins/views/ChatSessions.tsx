import { Popover } from "@base-ui/react/popover";
import type { ActionItem, ChatSessions } from "@beam/plugin-sdk";
import { Archive, ArchiveRestore, Check, Ellipsis, LoaderCircle, Trash2, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Run } from "../components/ViewTools";

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function History({ sessions, run }: { sessions: ChatSessions; run: Run }) {
  const [open, setOpen] = useState(false);
  const [archived, setArchived] = useState(false);
  const items = open ? sessions.items.filter(item => item.updatedAt && (item.state === "archived") === archived)
    .sort((a, b) => b.updatedAt - a.updatedAt) : [];
  function choose(action: ActionItem, id: string) {
    setOpen(false);
    run(action, id);
  }
  const move = archived ? sessions.restore : sessions.archive;
  const Move = archived ? ArchiveRestore : Archive;
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="icon-button ext-history-trigger" aria-label="Chat history" title="Chat history">
      <Ellipsis size={18} />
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
                onClick={() => choose(archived ? sessions.restore : sessions.select, item.id)}>
                <span dir="auto">{item.title}</span>
                <small>{archived ? "Restore · " : ""}{date.format(item.updatedAt)}</small>
              </button>
              {item.id === sessions.activeId && <Check size={14} aria-label="Current chat" />}
              <button className="icon-button" title={move.label} aria-label={move.label + " " + item.title}
                onClick={() => choose(move, item.id)}><Move size={15} /></button>
              <button className="icon-button ext-history-delete" title={sessions.delete.label}
                aria-label={sessions.delete.label + " " + item.title} onClick={() => choose(sessions.delete, item.id)}>
                <Trash2 size={15} />
              </button>
            </div>)}
          </div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

export function SessionTabs({ sessions, run }: { sessions: ChatSessions; run: Run }) {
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
    <History sessions={sessions} run={run} />
  </div>;
}
