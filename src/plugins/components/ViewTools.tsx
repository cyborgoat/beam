import type { ReactNode, Ref } from "react";
import { shortcuts, type ActionItem, type PluginEvent, type ListControl, type ListFilter, type ViewStatus } from "@beam/plugin-sdk";
import { Select } from "../../ui/controls";
import { actionTitle } from "../../shortcuts";
import { ArrowUpDown, ChevronDown, LoaderCircle } from "lucide-react";
import { Choices } from "../../ui/choices";
import { resolveIconGlyph } from "../../PluginIcon";

export type Dispatch = (event: PluginEvent) => number | undefined;
export type Run = (action: ActionItem, itemId?: string) => void;

export function Status({ status, children }: { status: ViewStatus; children?: ReactNode }) {
  return <div role={status.kind === "error" ? "alert" : "status"} className={status.kind === "loading" ? "ext-status delayed-loading" : "ext-status"}>
    {status.kind === "loading" && <LoaderCircle className="spin" size={14} />}
    {status.message}
    {children}
    {status.kind === "progress" && <progress aria-label={status.message} value={status.progress} max={1} />}
  </div>;
}

export function ViewTools({ controls, run, onChange, activeFilter, toggleFilter, shortcutFilter, shortcutTrigger }: {
  shortcutFilter?: ListFilter;
  shortcutTrigger?: Ref<HTMLButtonElement>;
  controls: ListControl[];
  run: Run;
  onChange: (id: string, value: string) => void;
  activeFilter?: ListFilter;
  toggleFilter: (id: string, trigger: HTMLButtonElement) => void;
}) {
  return <div className={controls.some(c => c.kind === "filter") ? "ext-list-controls" : "ext-tools"}>
    {controls.map(tool => {
      if (tool.kind === "filter") {
        const { filter } = tool;
        const selected = filter.groups.flatMap(group => group.options).find(o => o.value === filter.value);
        return <button key={filter.id} type="button" className="ext-control-filter"
          ref={shortcutFilter === filter ? shortcutTrigger : undefined}
          title={shortcutFilter === filter ? actionTitle({ label: filter.label, keybinding: shortcuts.filter }) : undefined}
          aria-expanded={activeFilter === filter} aria-haspopup="menu"
          onClick={event => toggleFilter(filter.id, event.currentTarget)}>
          <small>{filter.label}</small>
          <strong>{selected?.label ?? filter.value}</strong><ChevronDown size={14} />
        </button>;
      }
      if (tool.kind === "combobox" && tool.style === "sort") {
        const label = (value: string) => tool.options.find(o => o.value === value)?.label ?? value;
        return <div className="ext-sort" key={tool.id}>
          <Select label={tool.label + " · " + label(tool.value)} value={tool.value}
            trigger={<><ArrowUpDown size={14} /><span>{label(tool.value)}</span></>}
            options={tool.options.map(o => o.value)} renderOption={label}
            onChange={value => onChange(tool.id, value)} />
        </div>;
      }
      if (tool.kind !== "action") return <Choices {...tool} key={tool.id}
        onChange={value => onChange(tool.id, value)} />;
      const { action } = tool;
      const Icon = action.icon && resolveIconGlyph(action.icon);
      return <button key={action.id} className="ext-control-action" type="button" disabled={tool.disabled}
        title={actionTitle(action)} aria-label={action.label} onClick={() => run(action)}>
        {Icon ? <Icon size={16} /> : action.label}
      </button>;
    })}
  </div>;
}
