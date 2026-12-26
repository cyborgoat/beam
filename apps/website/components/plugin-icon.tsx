import Image from "next/image";
import { resolveIconGlyph } from "../../../src/pluginGlyphs";

const colors: Record<string, string> = {
  calculator: "from-orange-400 to-orange-700",
  link: "from-teal-400 to-teal-700",
  book: "from-emerald-400 to-teal-700",
  code: "from-emerald-400 to-teal-700",
  "check-square": "from-blue-400 to-blue-700",
};

export function PluginIcon({ icon, src, small = false }: { icon: string; src?: string; small?: boolean }) {
  if (src) {
    const size = small ? 36 : 56;
    return <Image src={src} alt="" width={size} height={size} className="shrink-0" />;
  }
  const Icon = resolveIconGlyph(icon);
  const color = colors[icon] ?? "from-violet-400 to-violet-700";
  const size = small ? "size-9 rounded-xl" : "size-14 rounded-2xl";
  return (
    <span className={`grid shrink-0 place-items-center bg-gradient-to-br text-white shadow-sm ${size} ${color}`}>
      <Icon size={small ? 19 : 30} aria-hidden="true" />
    </span>
  );
}

export function BeamAiBadge() {
  return <span className="rounded-md bg-primary px-2 py-0.5 text-xs font-medium whitespace-nowrap text-primary-foreground">Beam AI</span>;
}
