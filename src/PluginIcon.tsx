import { useCatalogIcon } from "./plugins/catalogIcons";
import { useState } from "react";
import { resolveIconGlyph } from "./pluginGlyphs";
export { pluginIconMap, resolveIconGlyph } from "./pluginGlyphs";

export function PluginIcon({ icon, custom, pluginId }: { icon: string; custom?: boolean; pluginId?: string }) {
  const [failed, setFailed] = useState("");
  const artwork = useCatalogIcon(pluginId, icon);
  if (artwork && artwork !== failed) {
    return <img className="plugin-icon custom-icon" alt="" src={"data:image/webp;base64," + artwork}
      onError={() => setFailed(artwork)} />;
  }
  if (custom && icon.startsWith("upload:")) {
    if (failed === icon) return <PluginIcon icon="link" />;
    const src = "data:image/png;base64," + icon.slice(7);
    return <img className="plugin-icon custom-icon" alt="" src={src} onError={() => setFailed(icon)} />;
  }
  const Glyph = resolveIconGlyph(icon);
  return (
    <span className="plugin-icon" aria-hidden="true">
      <Glyph />
    </span>
  );
}
