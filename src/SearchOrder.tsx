import { AppWindow, Command, FileText, Folder, Globe, GripVertical, Lock, RotateCcw } from "lucide-react";
import { useState } from "react";
import type { ModuleInfo } from "./bindings";
import { PluginIcon } from "./PluginIcon";
import { groupNames, orderedGroups } from "./searchGroups";

const icons: Record<string, typeof Folder> = {
  commands: Command, applications: AppWindow, folders: Folder, files: FileText,
};

interface Drag {
  id: string;
  origin: number;
  height: number;
  offset: number;
}

export function SearchOrder({ saved, modules, disabled, onSave }: {
  saved: string[];
  modules: ModuleInfo[];
  disabled: boolean;
  onSave: (order: string[]) => Promise<void>;
}) {
  const [drag, setDrag] = useState<Drag>();
  const [pending, setPending] = useState<string[]>();
  const [announcement, setAnnouncement] = useState("");
  const plugins = new Map(modules.filter(m => m.searchable_content).map(m => ["plugin:" + m.id, m]));
  const order = orderedGroups(pending ?? saved, [...plugins.values()].map(m => m.id));
  const visible = order.filter(id => !id.startsWith("plugin:") || plugins.has(id));
  const name = (id: string) => plugins.get(id)?.name ?? groupNames[id];
  const from = drag ? visible.indexOf(drag.id) : -1;
  const clamp = (i: number) => Math.max(0, Math.min(visible.length - 1, i));
  const to = drag ? clamp(from + Math.round(drag.offset / drag.height)) : -1;

  async function save(next: string[]) {
    setPending(next);
    try { await onSave(next); } finally { setPending(undefined); }
  }

  function move(index: number, target: number) {
    if (disabled || pending || index < 0 || index === target) return;
    const reordered = visible.slice();
    const [id] = reordered.splice(index, 1);
    reordered.splice(target, 0, id);
    let cursor = 0;
    void save(order.map(key => visible.includes(key) ? reordered[cursor++] : key));
    setAnnouncement(name(id) + ", position " + (target + 1) + " of " + visible.length);
  }

  return <section aria-labelledby="order-title">
    <div className="order-header">
      <h2 id="order-title" className="preferences-section-label">Search Result Order</h2>
      <button type="button" className="toolbar-button" disabled={disabled || !saved.length || !!drag}
        onClick={() => void save([])}><RotateCcw size={13}/>Reset to Default</button>
    </div>
    <p className="order-hint" id="order-help">Drag groups or use ↑ and ↓ to reorder. Aliases and instant answers come first. This order applies to strong matches first, then weaker matches.</p>
    <ol className="preference-card order-list">
      {drag && <li aria-hidden="true" className="order-slot" style={{top: to * drag.height, height: drag.height}}/>}
      {visible.map((id, index) => {
        const plugin = plugins.get(id);
        const Icon = icons[id];
        const active = drag?.id === id;
        const shift = index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0;
        const offset = drag ? active ? drag.offset : shift * drag.height : 0;
        return <li key={id} className={"order-row" + (active ? " dragging" : "")}
          style={{ transform: "translateY(" + offset + "px)" }}>
          <button type="button" className="order-grip" disabled={disabled && !pending}
            aria-label={"Move " + name(id)} aria-describedby="order-help"
            onKeyDown={event => {
              if (event.key === "Escape" && drag) {
                event.preventDefault();
                event.stopPropagation();
                setDrag(undefined);
              } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                if (!drag) move(index, clamp(index + (event.key === "ArrowUp" ? -1 : 1)));
              }
            }}
            onPointerDown={event => {
              if (event.button !== 0 || drag || pending) return;
              event.currentTarget.focus({preventScroll:true});
              event.currentTarget.setPointerCapture(event.pointerId);
              const height = event.currentTarget.parentElement!.getBoundingClientRect().height;
              setDrag({id, height, origin:event.clientY, offset:0});
            }}
            onPointerMove={event => {
              if (!active || !drag) return;
              const offset = Math.max(-from * drag.height, Math.min((visible.length - from - 1) * drag.height, event.clientY - drag.origin));
              setDrag({...drag,offset});
            }}
            onPointerUp={() => {
              if (active) move(from, to);
              setDrag(undefined);
            }}
            onLostPointerCapture={() => setDrag(undefined)}
          ><GripVertical size={16}/></button>
          {plugin ? <PluginIcon icon={plugin.icon} pluginId={plugin.id} /> : <Icon size={16}/>}
          <span>{name(id)}</span>
          {plugin && <small>{plugin.enabled ? "Plugin" : "Plugin · Disabled"}</small>}
        </li>;
      })}
    </ol>
    <div className="order-row order-pinned"><Globe size={16}/><span>Search Web</span><Lock size={12}/>Pinned</div>
    <span className="sr-only" role="status">{announcement}</span>
  </section>;
}
