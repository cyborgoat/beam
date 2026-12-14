import { BookOpen, Calculator, CodeXml, Globe, Link, Mail, Music, Puzzle, Star } from "lucide-react";

const icons: Record<string, typeof Link> = {
  calculator: Calculator, link: Link, globe: Globe, code: CodeXml, book: BookOpen, star: Star, mail: Mail, music: Music,
};

export function ExtensionIcon({ icon }: { icon: string }) {
  const Glyph = icons[icon] ?? Puzzle;
  return <span className="extension-icon" data-icon={icon} aria-hidden="true"><Glyph /></span>;
}
