import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ImageOff, LoaderCircle } from "lucide-react";
import { commands, type WorkspaceLocation } from "../../bindings";
import { label, t } from "../../i18n";
import { linkedImage } from "../editorTabs";
import { ImageTabs } from "./WorkspaceImage";
import { FilePreview } from "./FilePreview";

export type ImageScope = { pluginId: string; session: number; location: WorkspaceLocation };
export const DocumentImages = createContext<ImageScope | undefined>(undefined);

// Image nodes in MDXEditor only receive Markdown destinations.
// A worker never receives a loader, local file contents, or load/error events.
export function MarkdownImage({ source, alt, title }: { source: string; alt: string; title?: string }) {
  const scope = useContext(DocumentImages);
  if (!scope || !source) return <span>{alt}</span>;
  return <LocalImage key={JSON.stringify([scope, source])} scope={scope} source={source} alt={alt} title={title} />;
}

function LocalImage({ source, alt, title, scope }: { source: string; alt: string; title?: string; scope: ImageScope }) {
  const tabs = useContext(ImageTabs);
  const container = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [data, setData] = useState<string>();
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const name = alt || title || source.split(/[\\/]/).pop() || t("Image");
  const { pluginId, session, location } = scope;
  const load = near || zoom;
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: "280px" });
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!load) { setData(undefined); return; }
    let active = true;
    setError("");
    void commands.previewMarkdownImage(pluginId, session, location, source)
      .then(result => { if (active) setData(result); })
      .catch(reason => { if (active) setError(label(String(reason))); });
    return () => { active = false; };
  }, [load, attempt, pluginId, session, location, source]);

  return <span className="markdown-image" ref={container} contentEditable={false}>
    {error ? <button type="button" className="markdown-image-error" onClick={() => setAttempt(n => n + 1)}
      title={error + " · " + t("Retry")}>
      <ImageOff size={16} /><span>{name} · {error}</span><strong>{t("Retry")}</strong>
    </button> : data ? <button type="button" className="markdown-image-open" title={title ?? name}
      aria-label={t("Preview ") + name} onClick={() => {
        if (tabs) tabs.open(linkedImage(location.workspace, location.folder, source), true);
        else setZoom(true);
      }}>
      <img src={data} alt={alt} draggable={false}
        onLoad={({ currentTarget }) => setSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
        onError={() => setError(t("Could not read image."))}/>
    </button> : <span className="markdown-image-loading" role="status" aria-label={t("Loading…")}
      style={size && { width: size.width, aspectRatio: size.width / size.height }}>
      {near && <LoaderCircle className="spin" size={16}/>}
    </span>}
    {zoom && data && size && <FilePreview file={{ name, dataUrl: data, ...size }} close={() => setZoom(false)}/>}
  </span>;
}
