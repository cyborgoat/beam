import { convertFileSrc } from "@tauri-apps/api/core";
import { useState } from "react";
import { resolveIconGlyph } from "./pluginGlyphs";
export { pluginIconMap, resolveIconGlyph } from "./pluginGlyphs";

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
