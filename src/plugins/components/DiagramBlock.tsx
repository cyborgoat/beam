import { Dialog } from "@base-ui/react/dialog";
import { CodeXml, Expand, Minus, Plus, Scan, Workflow, X } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../../i18n.ts";
import { CopyButton } from "./ReaderControls";
import { renderDiagram, type Diagram } from "./diagram";

function DiagramPreview({ image }: { image: Diagram }) {
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{ x: number; y: number }>(undefined);
  const canvas = useRef<HTMLDivElement>(null);
  const center = useRef({ x: .5, y: .5 });
  function changeZoom(next: number) {
    const el = canvas.current!;
    center.current = {
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    };
    setZoom(next);
  }
  useLayoutEffect(() => {
    const el = canvas.current;
    if (el) el.scrollTo(center.current.x * el.scrollWidth - el.clientWidth / 2,
      center.current.y * el.scrollHeight - el.clientHeight / 2);
  }, [zoom]);
  return <Dialog.Root onOpenChange={open => { if (open) setZoom(1); }}>
    <Dialog.Trigger title={t("Expand diagram")} aria-label={t("Expand diagram")}><Expand size={13}/></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="ui-dialog-overlay"/>
      <Dialog.Popup className="ui-dialog reader-preview">
        <div className="reader-toolbar">
          <Dialog.Title>{t("Diagram")}</Dialog.Title>
          <button type="button" aria-label={t("Zoom out")} disabled={zoom <= 1} onClick={() => changeZoom(zoom / 2)}><Minus size={15}/></button>
          <button type="button" aria-label={t("Fit diagram")} title={t("Fit diagram")} onClick={() => setZoom(1)}><Scan size={14}/></button>
          <button type="button" aria-label={t("Zoom in")} disabled={zoom >= 16} onClick={() => changeZoom(zoom * 2)}><Plus size={15}/></button>
          <Dialog.Close aria-label={t("Close preview")}><X size={15}/></Dialog.Close>
        </div>
        <div className="reader-canvas" ref={canvas} tabIndex={0} data-pan={zoom > 1 || undefined}
          onPointerDown={e => {
            if (e.button !== 0 || zoom === 1) return;
            const el = e.currentTarget;
            drag.current = { x: el.scrollLeft + e.clientX, y: el.scrollTop + e.clientY };
            el.setPointerCapture(e.pointerId);
          }}
          onLostPointerCapture={() => { drag.current = undefined; }}
          onPointerMove={e => {
            if (!drag.current || !(e.buttons & 1)) return;
            e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
          }}>
          <img draggable={false} alt={t("Diagram")} src={image.url}
            style={{ width: zoom * 100 + "%", height: zoom * 100 + "%" }}/>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

export default memo(function DiagramBlock({ source }: { source: string }) {
  const root = useRef<HTMLElement>(null);
  const [image, setImage] = useState<Diagram | null>();
  const [showSource, toggle] = useState(false);
  useEffect(() => {
    let request: AbortController | undefined;
    const doc = document.documentElement;
    function draw() {
      request?.abort();
      const controller = request = new AbortController();
      void renderDiagram(source, doc.dataset.theme !== "light", controller.signal).then(result => {
        if (!controller.signal.aborted) setImage(result);
      });
    }
    const theme = new MutationObserver(draw);
    const visible = new IntersectionObserver(entries => {
      if (entries.some(item => item.isIntersecting)) {
        visible.disconnect();
        theme.observe(doc, { attributes: true, attributeFilter: ["data-theme"] });
        draw();
      }
    }, { rootMargin: "300px" });
    visible.observe(root.current!);
    return () => { request?.abort(); theme.disconnect(); visible.disconnect(); };
  }, [source]);

  return <section className="reader-code reader-diagram" ref={root}>
    <div className="reader-toolbar">
      <span>Mermaid</span>
      {image && <button type="button" onClick={() => toggle(!showSource)} aria-pressed={showSource}>
        {showSource ? <Workflow size={13}/> : <CodeXml size={14}/>}
        {showSource ? t("Diagram") : t("Source")}
      </button>}
      <CopyButton source={source}/>
      {image && <DiagramPreview image={image}/>}
    </div>
    {image === null && <p role="status">{t("Couldn’t draw this diagram. Showing source.")}</p>}
    {image === undefined ? <p role="status">{t("Loading…")}</p> : !image || showSource
      ? <pre><code>{source}</code></pre>
      : <img alt={t("Diagram")} src={image.url} style={{ width: Math.ceil(image.width) + 28 }} onError={() => setImage(null)}/>}
  </section>;
});
