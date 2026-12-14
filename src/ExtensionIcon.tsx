import {
  BookOpen,
  Calculator,
  Calendar,
  CheckSquare,
  Clock,
  CodeXml,
  FileText,
  Flag,
  Folder,
  Globe,
  Inbox,
  Link,
  ListTodo,
  Mail,
  Music,
  Paperclip,
  PlusCircle,
  Puzzle,
  Star,
  Tag,
  Terminal,
  Trash2,
} from "lucide-react";

export const extensionIconMap: Record<string, typeof Link> = {
  calculator: Calculator,
  link: Link,
  globe: Globe,
  code: CodeXml,
  book: BookOpen,
  star: Star,
  mail: Mail,
  music: Music,
  "check-square": CheckSquare,
  "list-todo": ListTodo,
  "plus-circle": PlusCircle,
  calendar: Calendar,
  paperclip: Paperclip,
  flag: Flag,
  inbox: Inbox,
  tag: Tag,
  folder: Folder,
  file: FileText,
  terminal: Terminal,
  clock: Clock,
  trash: Trash2,
};

export function resolveIconGlyph(icon?: string): typeof Link {
  return icon && Object.hasOwn(extensionIconMap, icon) ? extensionIconMap[icon] : Puzzle;
}

export function ExtensionIcon({ icon }: { icon: string }) {
  const Glyph = resolveIconGlyph(icon);
  return (
    <span className="extension-icon" data-icon={icon} aria-hidden="true">
      <Glyph />
    </span>
  );
}
