import { useEffect, useRef, useState } from "react";
import { Camera, Check, Copy, Crop, Download, Monitor, Square, Video, X } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { commands } from "./bindings";
import { label, t } from "./i18n";
import "./capture.css";

type Display = { id: number; w: number; h: number; active: boolean };
type Region = { x: number; y: number; w: number; h: number };
type Options = {
  display: number;
  region: Region;
  gif: boolean;
  quality: string;
  duration: number;
  cursor: boolean;
};
type Info = { mode: string; displays: Display[]; preferences: Record<string, string> };
type Result = { w: number; h: number; size: number; gif: boolean };
const control = (op: string, options?: Options) => commands.captureControl(op, JSON.stringify(options ?? {}));
const full = (d: Display) => ({ x: 0, y: 0, w: d.w, h: d.h });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const close = () => void control("close");

export default function Capture() {
  const [phase, setPhase] = useState<"bar" | "area" | "countdown" | "record" | "working" | "preview">("bar");
  const [info, setInfo] = useState<Info>();
  const [options, set] = useState<Options>();
  const [area, select] = useState(false);
  const [elapsed, tick] = useState(0);
  const [preview, show] = useState<Result>();
  const [error, fail] = useState("");
  const [busy, lock] = useState(false);
  const running = useRef(false);
  const [box, resize] = useState<Region>();
  const drag = useRef<{ x: number; y: number; origin?: Region } | undefined>(undefined);
  const display = info?.displays.find((d) => d.id === options?.display);

  async function finish(copy: boolean) {
    lock(true);
    fail("");
    try {
      if (copy) {
        await control("copy");
        close();
      } else if (await commands.captureSave()) close();
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  async function start(o: Options, region: boolean, finishMode = info?.preferences.finish) {
    if (running.current) return;
    running.current = true;
    fail("");
    try {
      if (region) {
        resize(undefined);
        setPhase("area");
        await control("area", o);
        return;
      }
      if (o.gif) {
        setPhase("countdown");
        tick(3);
        await control("countdown", o);
        for (let n = 3; n; n--) {
          tick(n);
          await sleep(1000);
        }
        tick(0);
        setPhase("record");
      } else setPhase("working");
      await control("start", o);
      const started = Date.now();
      let result: Result | null = null;
      while (!result) {
        await sleep(140);
        tick(Math.floor((Date.now() - started) / 1000));
        result = JSON.parse(await control("status"));
      }
      show(result);
      setPhase("preview");
      await control("panel", o);
      if (finishMode && finishMode !== "Preview") await finish(finishMode === "Copy immediately");
    } catch (e) {
      setPhase("bar");
      fail(String(e));
      try {
        const current: Info = JSON.parse(await control("info"));
        const d = current.displays.find((d) => d.id === o.display) ?? current.displays[0];
        const reset = { ...o, display: d.id, region: full(d) };
        setInfo(current);
        set(reset);
        await control("bar", reset);
      } catch {
        await control("fallback");
      }
    } finally {
      running.current = false;
    }
  }
  useEffect(() => {
    let active = true;
    void control("info")
      .then(async (raw) => {
        if (!active) return;
        const result: Info = JSON.parse(raw);
        const { mode, preferences: p, displays } = result;
        const d = displays.find((d) => d.active) ?? displays[0];
        if (!d) throw new Error(t("No display available"));
        const o = {
          display: d.id,
          region: full(d),
          gif: mode.startsWith("gif"),
          quality: p.quality ?? "Balanced",
          cursor: mode.startsWith("gif") && p.cursor !== "false",
          duration: Number(p.duration) || 30,
        };
        setInfo(result);
        set(o);
        select(mode.endsWith("area"));
        if (mode === "bar") await control("bar", o);
        else await start(o, mode.endsWith("area"), p.finish ?? "Preview");
      })
      .catch((e) => {
        fail(String(e));
        void control("fallback");
      });
    return () => {
      active = false;
    };
  }, []);
  function confirm() {
    if (!options || !display) return;
    if (
      phase === "bar" &&
      (!options.gif || (Number.isInteger(options.duration) && options.duration >= 5 && options.duration <= 60))
    )
      void start({ ...options, region: full(display) }, area);
    else if (phase === "area" && box?.w && box.h) void start({ ...options, region: box }, false);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.repeat || busy) return;
      if (e.key === "Escape") close();
      else if (e.key === "Enter" && !(e.target as HTMLElement).closest("button,input,select")) confirm();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const cancel = (
    <button title={t("Cancel")} aria-label={t("Cancel")} onClick={close}>
      <X size={17} />
    </button>
  );
  if (!options || !display)
    return error ? (
      <div className="cap cap-error">
        {error}
        {cancel}
      </div>
    ) : null;
  const o = options;
  if (phase === "area") {
    const point = (e: React.PointerEvent) => ({
      x: Math.max(0, Math.min(display.w, Math.round((e.clientX * display.w) / innerWidth))),
      y: Math.max(0, Math.min(display.h, Math.round((e.clientY * display.h) / innerHeight))),
    });
    return (
      <div
        className="cap cap-area"
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = point(e),
            corner = (e.target as HTMLElement).dataset.corner;
          if (box && corner)
            drag.current = {
              x: box.x + (corner.includes("l") ? box.w : 0),
              y: box.y + (corner.includes("t") ? box.h : 0),
            };
          else
            drag.current = {
              ...p,
              origin: (e.target as HTMLElement).classList.contains("cap-box") ? box : undefined,
            };
        }}
        onPointerMove={(e) => {
          const anchor = drag.current;
          if (!anchor) return;
          const p = point(e),
            b = anchor.origin;
          resize(
            b
              ? {
                  ...b,
                  x: Math.max(0, Math.min(display.w - b.w, b.x + p.x - anchor.x)),
                  y: Math.max(0, Math.min(display.h - b.h, b.y + p.y - anchor.y)),
                }
              : {
                  x: Math.min(anchor.x, p.x),
                  y: Math.min(anchor.y, p.y),
                  w: Math.abs(p.x - anchor.x),
                  h: Math.abs(p.y - anchor.y),
                },
          );
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
        }}
      >
        {box && (
          <div
            className="cap-box"
            style={{
              left: (100 * box.x) / display.w + "%",
              top: (100 * box.y) / display.h + "%",
              width: (100 * box.w) / display.w + "%",
              height: (100 * box.h) / display.h + "%",
            }}
          >
            {["tl", "tr", "bl", "br"].map((c) => (
              <i key={c} data-corner={c} />
            ))}
          </div>
        )}
        <div className="cap-tools">
          {box ? box.w + " × " + box.h : t("Drag to select an area")}
          <small>{t("Press Enter to confirm or Esc to cancel")}</small>
          {cancel}
          <button className="cap-main" disabled={!box?.w || !box.h} onClick={confirm}>
            <Check size={16} />
            {o.gif ? t("Record GIF") : t("Take screenshot")}
          </button>
        </div>
      </div>
    );
  }
  if (phase === "countdown" || phase === "record" || phase === "working")
    return (
      <div className="cap cap-center">
        <div className="cap-tools">
          {phase === "record" ? (
            <>
              <i /> {elapsed}s / {o.duration}s
              <button
                title={t("Stop recording")}
                onClick={() => {
                  void control("stop");
                  setPhase("working");
                }}
              >
                <Square fill="currentColor" size={14} />
              </button>
            </>
          ) : phase === "countdown" ? (
            elapsed
          ) : (
            t("Preparing capture…")
          )}
          {cancel}
        </div>
      </div>
    );
  return (
    <main className="cap cap-panel">
      {phase === "preview" && preview ? (
        <>
          <img src={convertFileSrc("preview", "beam-capture")} alt={preview.gif ? "GIF" : "PNG"} />
          <footer>
            <small>
              {preview.w} × {preview.h} · {preview.gif ? "GIF" : "PNG"} · {(preview.size / 1048576).toFixed(2)} MB
            </small>
            <button disabled={busy} onClick={close}>
              {t("Discard")}
            </button>
            <button disabled={busy} onClick={() => void finish(false)}>
              <Download size={15} />
              {t("Save As…")}
            </button>
            <button disabled={busy} className="cap-main" onClick={() => void finish(true)}>
              <Copy size={15} />
              {t("Copy")}
            </button>
          </footer>
        </>
      ) : (
        <>
          <header>
            <strong>{t("Screen Capture")}</strong>
            <select
              aria-label={t("Full display")}
              value={o.display}
              onChange={(e) => set({ ...o, display: +e.target.value })}
            >
              {info?.displays.map((d, i) => (
                <option key={d.id} value={d.id}>
                  {t("Display {0}", i + 1)} · {d.w} × {d.h}
                </option>
              ))}
            </select>
            {cancel}
          </header>
          <section>
            <div>
              <button aria-pressed={!o.gif} onClick={() => set({ ...o, gif: false, cursor: false })}>
                <Camera size={16} />
                {t("Screenshot")}
              </button>
              <button
                aria-pressed={o.gif}
                onClick={() => set({ ...o, gif: true, cursor: info?.preferences.cursor !== "false" })}
              >
                <Video size={16} />
                GIF
              </button>
            </div>
            <div>
              <button aria-pressed={!area} onClick={() => select(false)}>
                <Monitor size={16} />
                {t("Full display")}
              </button>
              <button aria-pressed={area} onClick={() => select(true)}>
                <Crop size={16} />
                {t("Select area")}
              </button>
            </div>
          </section>
          <footer>
            {o.gif && (
              <>
                <select
                  aria-label={t("GIF quality")}
                  value={o.quality}
                  onChange={(e) => set({ ...o, quality: e.target.value })}
                >
                  {["Small", "Balanced", "High"].map((q, i) => (
                    <option value={q} key={q}>
                      {label(q)} · {[640, 1280, 1600][i]}px
                    </option>
                  ))}
                </select>
                <label>
                  <input
                    aria-label={t("Seconds")}
                    type="number"
                    min={5}
                    max={60}
                    value={o.duration || ""}
                    onChange={(e) => set({ ...o, duration: +e.target.value })}
                  />{" "}
                  s
                </label>
                <label>
                  <input type="checkbox" checked={o.cursor} onChange={() => set({ ...o, cursor: !o.cursor })} />
                  {t("Include pointer")}
                </label>
              </>
            )}
            <button
              className="cap-main"
              disabled={o.gif && (!Number.isInteger(o.duration) || o.duration < 5 || o.duration > 60)}
              onClick={confirm}
            >
              {o.gif ? t("Record GIF") : t("Take screenshot")}
            </button>
          </footer>
        </>
      )}
      {error && (
        <div className="cap-error" role="alert">
          {error}
          <button onClick={() => fail("")}>{t("Cancel")}</button>
        </div>
      )}
    </main>
  );
}
