import icons from "./icons.json" with { type: "json" };
export const builtinIcons: readonly string[] = icons;
export function iconPicker(id: string, label: string, value: string) {
  return {
    kind: "select" as const,
    style: "icons" as const,
    id,
    label,
    value,
    options: builtinIcons.map((icon) => ({
      icon,
      value: icon,
      label: icon.replaceAll("-", " ").replace(/(^| )\w/g, (c) => c.toUpperCase()),
    })),
  };
}
