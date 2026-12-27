import { t } from "./i18n.ts";
import { Notice } from "./ui/feedback";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, CornerDownLeft, ArrowLeft } from "lucide-react";
import { ignoreKey, useFocusRecovery, type LauncherKey } from "./useLauncherFocus";
import { commands, type Preview, type SearchItem } from "./bindings";
import { errorMessage } from "./preferences-client";
import type { PDFDocumentProxy } from "pdfjs-dist";

function PdfPages({ data }: { data: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    void (async () => {
      const [lib, worker] = await Promise.all([
        import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
      ]);
      if (!active) return;
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      const task = lib.getDocument({ data: Uint8Array.from(atob(data), c => c.charCodeAt(0)), useWasm: false,
        maxImageSize: 16_000_000, useSystemFonts: true });
      dispose = () => void task.destroy();
      const doc = await task.promise;
      if (active) setPdf(doc);
    })().catch(() => { if (active) setError(t("Couldn’t preview this PDF. It may be protected or damaged.")); });
    return () => { active = false; dispose?.(); };
  }, [data]);
  useEffect(() => {
    if (!pdf) return;
    let active = true;
    let cancel: (() => void) | undefined;
    void pdf.getPage(page).then(async p => {
      if (!active || !canvas.current) return;
      const raw = p.getViewport({ scale: 1 });
      const viewport = p.getViewport({ scale: Math.min(1170 / raw.width, 2200 / raw.height) });
      canvas.current.width = viewport.width;
      canvas.current.height = viewport.height;
      canvas.current.parentElement?.scrollTo(0, 0);
      const render = p.render({ canvas: canvas.current, viewport });
      cancel = () => render.cancel();
      await render.promise;
    }).catch(() => { if (active) setError(t("Couldn’t render this page.")); });
    return () => { active = false; cancel?.(); };
  }, [pdf, page]);

  if (error || !pdf) return <div className="beam-empty">{error || t("Loading PDF…")}</div>;
  return <>
    <div className="preview-pdf"><canvas ref={canvas} /></div>
    <div className="preview-pages">
      <button className="icon-button" aria-label={t("Previous page")} disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
      {page} / {pdf.numPages}
      <button className="icon-button" aria-label={t("Next page")} disabled={page >= pdf.numPages} onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button>
    </div>
  </>;
}

export function FilePreview({ file, back, open, openError }: {
  file: SearchItem; back: () => void; open: () => void; openError: string;
}) {
  const panel = useRef<HTMLElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, [file.path]);
  useEffect(() => {
    let active = true;
    void commands.previewFile(file.path).then(p => { if (active) setPreview(p); })
      .catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [file.path]);
  function handleKey(e: LauncherKey) {
    if (ignoreKey(e)) return;
    const button = e.target instanceof Element && e.target.closest("button");
    if (e.key === "Escape" || (e.key === " " && !button) || e.key === "Backspace") {
      e.preventDefault();
      if (!e.repeat) back();
    } else if (e.key === "Enter" && !button) {
      e.preventDefault();
      if (!e.repeat) open();
    }
  }
  useFocusRecovery(true, () => panel.current, handleKey);
  return <section className="beam-tool" tabIndex={-1} ref={panel} onKeyDown={handleKey}>
    <header className="beam-tool-head">
      <button className="icon-button" aria-label={t("Close preview")} onClick={back}><ArrowLeft size={16} /></button>
      <strong title={file.path}>{file.name}</strong>
      <button className="toolbar-button" onClick={open}>{t("Open")} <CornerDownLeft size={13} /></button>
    </header>
    <div className="preview-area">
      {error || !preview ? <div className="beam-empty">{error || t("Loading preview…")}</div>
        : preview.kind === "image" ? <img src={preview.url} alt={file.name} onError={() => setError(t("Couldn’t display this image."))} />
        : preview.kind === "pdf" ? <PdfPages data={preview.data} />
        : <pre tabIndex={0}>{preview.text || t("Empty file")}{preview.truncated && "\n\n… " + t("Preview limited to 128 KB")}</pre>}
    </div>
    {openError && <Notice>{openError}</Notice>}
    <footer className="footer"><span>{t("Space or Esc to close")}</span><span className="preview-path" title={file.path}>{file.path}</span></footer>
  </section>;
}
