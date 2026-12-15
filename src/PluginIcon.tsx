import { convertFileSrc } from "@tauri-apps/api/core";
import { useState } from "react";
import {
  Search,
  Camera,
  Video,
  Headphones,
  Cloud,
  Database,
  Server,
  Gamepad,
  Briefcase,
  GraduationCap,
  ShoppingBag,
  MapPin,
  MessageCircle,
  Newspaper,
  Bookmark,
  Heart,
  Sun,
  Image,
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

export const pluginIconMap: Record<string, typeof Link> = {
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
  search: Search,
  camera: Camera,
  video: Video,
  headphones: Headphones,
  cloud: Cloud,
  database: Database,
  server: Server,
  gamepad: Gamepad,
  briefcase: Briefcase,
  "graduation-cap": GraduationCap,
  "shopping-bag": ShoppingBag,
  "map-pin": MapPin,
  "message-circle": MessageCircle,
  newspaper: Newspaper,
  bookmark: Bookmark,
  heart: Heart,
  sun: Sun,
  image: Image,
};

export function resolveIconGlyph(icon?: string): typeof Link {
  return icon && Object.hasOwn(pluginIconMap, icon) ? pluginIconMap[icon] : Puzzle;
}

export function PluginIcon({ icon, custom }: { icon: string; custom?: boolean }) {
  const [failed, setFailed] = useState("");
  if (custom && /^(custom|upload):/.test(icon)) {
    if (failed === icon) return <PluginIcon icon="link" />;
    const src = icon.startsWith("custom:")
      ? convertFileSrc("quicklink-" + icon.slice(7), "beam-icon")
      : "data:image/png;base64," + icon.slice(7);
    return <img className="plugin-icon custom-icon" alt="" src={src} onError={() => setFailed(icon)} />;
  }
  const Glyph = resolveIconGlyph(icon);
  return (
    <span className="plugin-icon" data-icon={icon} aria-hidden="true">
      <Glyph />
    </span>
  );
}
