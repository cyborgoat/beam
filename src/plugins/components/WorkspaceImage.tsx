import { createContext, useEffect, useState } from "react";
import { commands, type PluginBundle } from "../../bindings";
import { label, t } from "../../i18n";
import { errorMessage } from "../../preferences-client";
import type { ImageFile } from "../editorTabs";
import { ImageViewport } from "./FilePreview";

export const ImageTabs = createContext<{
  active?: ImageFile;
  document(id: string, preview: boolean): void;
  open(image: ImageFile, preview: boolean): void;
  changed(image: ImageFile, next?: ImageFile): void;
} | undefined>(undefined);

export function WorkspaceImage({ image, bundle }: { image: ImageFile; bundle: PluginBundle }) {
  const { workspace, folder, name, source, removed } = image;
  const [data, setData] = useState<string>();
  const [error, setError] = useState("");
  const [size, setSize] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (removed) return;
    let current = true;
    setError("");
    setData(undefined);
    setSize("");
    void commands.previewMarkdownImage(bundle.plugin_id, bundle.revision, { workspace, folder }, source)
      .then(url => { if (current) setData(url); })
      .catch(reason => { if (current) setError(label(errorMessage(reason))); });
    return () => { current = false; };
  }, [bundle.plugin_id, bundle.revision, workspace, folder, source, removed, attempt]);
  if (removed || error) return <div className="editor-image-status" role="alert">
    {removed ? t("This file was moved to Trash.") : error}
    {!removed && <button type="button" onClick={() => setAttempt(n => n + 1)}>{t("Retry")}</button>}
  </div>;
  if (!data) return <div className="editor-image-status" role="status">{t("Loading…")}</div>;
  return <div className="editor-image">
    <ImageViewport name={name} dataUrl={data} onSize={setSize} onError={() => setError(t("Could not read image."))}/>
    <small>{size}</small>
  </div>;
}
