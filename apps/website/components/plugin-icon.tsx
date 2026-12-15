import { resolveIconGlyph } from "../../../src/pluginGlyphs";

export function PluginIcon({ icon }: { icon: string }) {
  const Icon = resolveIconGlyph(icon);
  const color =
    icon === "calculator"
      ? "from-orange-400 to-orange-700"
      : icon === "link"
        ? "from-teal-400 to-teal-700"
        : "from-blue-400 to-blue-700";
  return (
    <span
      className={
        "grid size-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br text-white shadow-sm " + color
      }
    >
      <Icon size={30} aria-hidden="true" />
    </span>
  );
}
