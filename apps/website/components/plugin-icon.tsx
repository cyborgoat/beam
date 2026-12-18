import { resolveIconGlyph } from "../../../src/pluginGlyphs";

const colors: Record<string, string> = {
  calculator: "from-orange-400 to-orange-700",
  link: "from-teal-400 to-teal-700",
  book: "from-emerald-400 to-teal-700",
  code: "from-emerald-400 to-teal-700",
  "check-square": "from-blue-400 to-blue-700",
};

export function PluginIcon({ icon, small = false }: { icon: string; small?: boolean }) {
  const Icon = resolveIconGlyph(icon);
  const color = colors[icon] ?? "from-violet-400 to-violet-700";
  const size = small ? "size-6 rounded-md" : "size-14 rounded-2xl";
  return (
    <span className={`grid shrink-0 place-items-center bg-gradient-to-br text-white shadow-sm ${size} ${color}`}>
      <Icon size={small ? 15 : 30} aria-hidden="true" />
    </span>
  );
}
