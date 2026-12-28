import { Dialog } from "@base-ui/react/dialog";
import { Check, ChevronDown, ChevronUp, CodeXml, Expand, LoaderCircle, Minus, Plus, Scan, Workflow, X } from "lucide-react";
import { memo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../i18n.ts";
import { CopyButton } from "./ReaderControls";
import { renderDiagram, type Diagram } from "./diagram";

const inset = 14;

function updateFade(el: HTMLDivElement) {
  el.toggleAttribute("data-more", el.scrollTop + el.clientHeight < el.scrollHeight - 1);
}

function DiagramCanvas({ image, scale, onZoom, preview, maxHeight, onError, onEdit }: {
  image: Diagram;
  scale: number;
  onZoom: (scale: number) => void;
  preview?: boolean;
  maxHeight?: number;
  onError?: () => void;
  onEdit?: () => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const graphic = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number }>(undefined);
  const panned = useRef(false);
  const anchor = useRef<{ x: number; y: number; u: number; v: number }>(undefined);
  const previous = useRef(scale);

  const zoomAt = useEffectEvent((factor: number, x: number, y: number) => {
    const min = preview ? 1 : Math.min(.25, scale);
    const next = Math.min(preview ? 16 : 4, Math.max(min, scale * factor));
    if (next === scale) return;
    const rect = graphic.current!.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    anchor.current = { x, y, u: (x - rect.left) / rect.width, v: (y - rect.top) / rect.height };
    onZoom(next);
  });

  useEffect(() => {
    const el = canvas.current!;
    let pinch = 0;
    function wheel(e: WheelEvent) {
      // Trackpad swipes and unmodified wheel events should scroll normally.
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (pinch || !e.deltaY) return;
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      zoomAt(Math.exp(-Math.max(-20, Math.min(20, delta)) * .01), e.clientX, e.clientY);
    }
    // WKWebView reports pinch as cumulative gesture scales instead of Ctrl+wheel.
    function gesture(event: Event) {
      event.preventDefault();
      const e = event as MouseEvent & { scale: number };
      if (e.type === "gestureend") { pinch = 0; return; }
      if (e.type === "gesturechange" && pinch && e.scale > 0) zoomAt(e.scale / pinch, e.clientX, e.clientY);
      pinch = e.scale;
    }
    const controller = new AbortController();
    const options = { passive: false, signal: controller.signal };
    el.addEventListener("wheel", wheel, options);
    for (const name of ["gesturestart", "gesturechange", "gestureend"]) el.addEventListener(name, gesture, options);
    return () => controller.abort();
  }, []);

  useLayoutEffect(() => {
    const el = canvas.current!;
    const point = anchor.current;
    if (point) {
      // Keep the same point of the image under the pointer after layout.
      const rect = graphic.current!.getBoundingClientRect();
      el.scrollBy(rect.left + point.u * rect.width - point.x, rect.top + point.v * rect.height - point.y);
      anchor.current = undefined;
    } else if (scale !== previous.current) {
      const ratio = scale / previous.current;
      const x = el.clientWidth / 2 - inset;
      const y = preview ? el.clientHeight / 2 - inset : 0;
      const centered = !preview && image.width * previous.current <= x * 2;
      el.scrollTo(centered ? image.width * scale / 2 - x : (el.scrollLeft + x) * ratio - x,
        (el.scrollTop + y) * ratio - y);
    }
    previous.current = scale;
  }, [scale, image, preview]);

  useLayoutEffect(() => {
    const el = canvas.current!;
    const observer = new ResizeObserver(() => {
      if (!preview) updateFade(el);
      el.toggleAttribute("data-pan", el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight);
    });
    observer.observe(el);
    observer.observe(graphic.current!);
    return () => observer.disconnect();
  }, [preview]);

  return <div className={preview ? "reader-canvas" : "diagram-scroll"} ref={canvas} tabIndex={0}
    style={{ padding: inset, maxHeight }}
    data-editable={!!onEdit || undefined}
    onClick={() => { if (!panned.current) onEdit?.(); }}
    onScroll={preview ? undefined : event => updateFade(event.currentTarget)}
    onPointerDown={e => {
      const el = e.currentTarget;
      panned.current = false;
      if (e.button !== 0 || !el.hasAttribute("data-pan")) return;
      drag.current = { x: el.scrollLeft + e.clientX, y: el.scrollTop + e.clientY };
      el.setPointerCapture(e.pointerId);
    }}
    onLostPointerCapture={() => { drag.current = undefined; }}
    onPointerMove={e => {
      if (!drag.current || !(e.buttons & 1)) return;
      if (!panned.current && Math.hypot(e.movementX, e.movementY) === 0) return;
      panned.current = true;
      e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
    }}>
    <img ref={graphic} draggable={false} alt={t("Diagram")} src={image.url} onError={onError}
      style={preview ? { width: scale * 100 + "%", height: scale * 100 + "%" }
        : { width: image.width * scale, height: image.height * scale }}/>
  </div>;
}

function DiagramPreview({ image }: { image: Diagram }) {
  const [zoom, setZoom] = useState(1);
  return <Dialog.Root onOpenChange={open => { if (open) setZoom(1); }}>
    <Dialog.Trigger title={t("Expand diagram")} aria-label={t("Expand diagram")}><Expand size={13}/></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="ui-dialog-overlay"/>
      <Dialog.Popup className="ui-dialog reader-preview">
        <div className="reader-toolbar">
          <Dialog.Title>{t("Diagram")}</Dialog.Title>
          <button type="button" aria-label={t("Zoom out")} disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom / 2))}><Minus size={15}/></button>
          <button type="button" aria-label={t("Fit diagram")} title={t("Fit diagram")} onClick={() => setZoom(1)}><Scan size={14}/></button>
          <button type="button" aria-label={t("Zoom in")} disabled={zoom >= 16} onClick={() => setZoom(Math.min(16, zoom * 2))}><Plus size={15}/></button>
          <Dialog.Close aria-label={t("Close preview")}><X size={15}/></Dialog.Close>
        </div>
        <DiagramCanvas image={image} scale={zoom} onZoom={setZoom} preview/>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

type DiagramEditor = { editing: boolean; setEditing(open: boolean): void; input: ReactNode };

export default memo(function DiagramBlock({ source, editor }: { source: string; editor?: DiagramEditor }) {
  const root = useRef<HTMLElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const [image, setImage] = useState<Diagram | null>();
  const [showSource, toggle] = useState(false);
  const [zoom, setZoom] = useState<number | "fit">(editor ? "fit" : 1);
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(0);
  const [limit, setLimit] = useState(() => Math.floor(window.innerHeight * .65));

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth);
      setLimit(Math.floor(window.innerHeight * .65));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  const fit = image && width ? Math.min(1, Math.max(1, width - 2 * inset) / image.width,
    Math.max(1, limit - 2 * inset) / image.height) : 1;
  const scale = zoom === "fit" ? fit : zoom;
  const tall = image && zoom !== "fit" && image.height * scale + 2 * inset > limit;
  const editable = !!editor;
  const rendered = useRef(false);
  useEffect(() => {
    let request: AbortController | undefined;
    let timer: number | undefined;
    const doc = document.documentElement;
    function draw() {
      request?.abort();
      rendered.current = true;
      if (!source.trim() || source.length > 32768) { setImage(null); return; }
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
        if (editable && rendered.current) timer = window.setTimeout(draw, 250);
        else draw();
      }
    }, { rootMargin: "300px" });
    visible.observe(root.current!);
    return () => { window.clearTimeout(timer); request?.abort(); theme.disconnect(); visible.disconnect(); };
  }, [source, editable]);

  const edit = editor && !editor.editing ? () => editor.setEditing(true) : undefined;
  return <section className="reader-code reader-diagram" ref={root} contentEditable={editable ? false : undefined}
    onKeyDown={event => {
      if (editor?.editing && event.target instanceof HTMLTextAreaElement && event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.stopPropagation();
        event.preventDefault();
        editor.setEditing(false);
        editButton.current?.focus({ preventScroll: true });
      }
    }}>
    <div className="reader-toolbar">
      <span>Mermaid</span>
      {image && !showSource && <div className="diagram-zoom">
        <button type="button" aria-label={t("Zoom out")} title={t("Zoom out")} disabled={scale <= .25}
          onClick={() => setZoom((Math.ceil(scale * 4) - 1) / 4)}><Minus size={13}/></button>
        <button type="button" title={t("Reset zoom")} onClick={() => setZoom(1)}>
          {Math.max(1, Math.round(scale * 100))}%
        </button>
        <button type="button" aria-label={t("Zoom in")} title={t("Zoom in")} disabled={scale >= 4}
          onClick={() => setZoom((Math.floor(scale * 4) + 1) / 4)}><Plus size={13}/></button>
        <button type="button" aria-label={t("Fit diagram")} title={t("Fit diagram")} aria-pressed={zoom === "fit"}
          onClick={() => { setExpanded(false); setZoom("fit"); }}><Scan size={13}/><span>{t("Fit")}</span></button>
      </div>}
      {editor ? <button ref={editButton} type="button" onClick={() => editor.setEditing(!editor.editing)}
        aria-expanded={editor.editing} aria-label={editor.editing ? t("Done") : t("Edit diagram")}
        title={editor.editing ? t("Done") : t("Edit diagram")}>
        {editor.editing ? <Check size={14}/> : <CodeXml size={14}/>}
        <span>{editor.editing ? t("Done") : t("Edit diagram")}</span>
      </button> : image && <button type="button" onClick={() => toggle(!showSource)} aria-pressed={showSource}
        aria-label={showSource ? t("Diagram") : t("Source")} title={showSource ? t("Diagram") : t("Source")}>
        {showSource ? <Workflow size={13}/> : <CodeXml size={14}/>}
        <span>{showSource ? t("Diagram") : t("Source")}</span>
      </button>}
      <CopyButton source={source}/>
      {image && <DiagramPreview image={image}/>}
    </div>
    {editor?.editing && editor.input}
    {image === null && <p role="status">{t("Couldn’t draw this diagram. Showing source.")}</p>}
    {image === undefined ? <div className="diagram-loading" role="status" aria-label={t("Loading…")}>
      <LoaderCircle size={18} className="spin"/></div> : !image || showSource
      ? !editor?.editing && <pre onClick={edit}><code>{source}</code></pre>
      : <>
        <DiagramCanvas image={image} scale={scale} onZoom={setZoom} maxHeight={expanded ? undefined : limit}
          onError={() => setImage(null)} onEdit={edit}/>
        {tall && <button type="button" className="diagram-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? t("Show less") : t("Show full diagram")}
          {expanded ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
        </button>}
      </>}
  </section>;
});
