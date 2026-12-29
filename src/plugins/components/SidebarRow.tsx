import { ChevronRight } from "lucide-react";
import type { ComponentPropsWithRef, ReactNode } from "react";

type Props = ComponentPropsWithRef<"button"> & {
  level: number;
  icon: ReactNode;
  label: string;
  editor?: ReactNode;
};

export function SidebarRow({ level, icon, label, editor, children, ...button }: Props) {
  const style = { paddingLeft: 8 + level * 14 };
  const expanded = button["aria-expanded"];
  const content = <>
    {expanded !== undefined && <ChevronRight size={13} data-expanded={expanded} />}
    {icon}
    {editor ?? <span>{label}</span>}
    {children}
  </>;
  // Keep the input out of a clickable, draggable button while editing.
  if (editor) return <div className="plugin-sidebar-row" style={style} aria-current={button["aria-current"]}
    onContextMenu={event => event.stopPropagation()}>{content}</div>;
  return <button type="button" className="plugin-sidebar-row" style={style} {...button}>{content}</button>;
}
