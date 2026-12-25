import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { FolderOpen, Globe, Info, LayoutGrid, Monitor, Puzzle, Settings, Settings2 } from "lucide-react";
import { Fragment, useState } from "react";
import type { CommandRow, LauncherItem as Row } from "./bindings";
import { PluginIcon } from "./PluginIcon";
import { isLiveRow } from "./plugins/liveSearch";
import { titleMatches } from "./titleMatches";

// Keep the command's own title for favorites and invocation.
export function resultName(item: Row) {
  return "kind" in item && item.plugin_match === "entry" ? item.group : item.name;
}

export function ResultTitle({ name, term }: { name: string; term: string }) {
  let offset = 0;
  const spans = titleMatches(name, term).map(({ start, end }) => {
    const prefix = name.slice(offset, start);
    offset = end;
    return <Fragment key={start}>{prefix}<mark>{name.slice(start, end)}</mark></Fragment>;
  });
  return <>{spans}{name.slice(offset)}</>;
}

function coreResultGlyph(item: CommandRow) {
  if (item.kind === "web") return Globe;
  switch (item.id) {
    case "beam.core/settings": return Settings2;
    case "beam.core/appearance": return Monitor;
    case "beam.core/scope": return FolderOpen;
    case "beam.core/plugins": return Puzzle;
    case "beam.core/widgets": return LayoutGrid;
    case "beam.core/about": return Info;
    default: return Settings;
  }
}

export function ResultIcon({ item, revision }: { item: Row; revision: number }) {
  const [image, setImage] = useState<{ source: string; loaded: boolean }>();
  if ("actions" in item) {
    if (item.plugin !== "core") return item.icon ? <PluginIcon icon={item.icon} pluginId={isLiveRow(item) ? undefined : item.plugin} custom={isLiveRow(item)} /> : <span aria-hidden="true" />;
    const configurePluginId = item.id.startsWith("beam.core/configure/")
      ? item.id.slice("beam.core/configure/".length)
      : undefined;
    if (configurePluginId && item.icon) {
      return <PluginIcon icon={item.icon} pluginId={configurePluginId} />;
    }
    const Glyph = coreResultGlyph(item);
    return (
      <span className="result-icon result-icon-glyph" aria-hidden="true">
        <Glyph size={16} />
      </span>
    );
  }
  const source = isTauri()
    ? `${convertFileSrc("icon", "beam-icon")}?path=${encodeURIComponent(item.path)}&revision=${revision}`
    : "";
  const failed = !source || (image?.source === source && !image.loaded);
  return (
    <span className="result-icon" aria-hidden="true">
      {failed ? "?" : (
        <img key={source} src={source} alt="" loading="lazy" decoding="async"
          onLoad={() => setImage({ source, loaded: true })}
          onError={() => setImage({ source, loaded: false })}
          className={image?.source === source ? undefined : "pending"} />
      )}
    </span>
  );
}
