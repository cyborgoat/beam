import { useEffect, useRef, useState } from "react";
import { Camera, Check, Copy, Crop, Download, Monitor, SlidersHorizontal, Square, Trash2, Video, X } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { commands } from "./bindings";
import type { CaptureAction } from "@beam/plugin-sdk";
import { t } from "./i18n";
import "./capture.css";

type Display = { id: number; w: number; h: number; active: boolean };
type Region = { x: number; y: number; w: number; h: number };
type Options = {
  display: number;
  region: Region;
  gif: boolean;
  quality: "small" | "balanced" | "high";
  finish: "preview" | "copy" | "save";
  duration: number;
  cursor: boolean;
};
type Info = Pick<Options, "quality" | "finish" | "cursor" | "duration"> & {
  mode: "bar" | CaptureAction;
  displays: Display[];
  actions: CaptureAction[];
};
type Result = { w: number; h: number; size: number; gif: boolean };
const control = (op: string, options?: Options) => commands.captureControl(op, JSON.stringify(options ?? {}));
const full = (d: Display) => ({ x: 0, y: 0, w: d.w, h: d.h });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const close = () => void control("close");
const countdownSeconds = 3;

export default function Capture() {
  const [phase, setPhase] = useState<"bar" | "area" | "countdown" | "record" | "working" | "preview">("bar");
  const [info, setInfo] = useState<Info>();
  const [options, set] = useState<Options>();
  const [expanded, expand] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const barDisplay = useRef<number>(0);
  const [duration, editDuration] = useState("30");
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
  async function start(o: Options, region: boolean) {
    if (running.current) return;
    running.current = true;
    expand(false);
    set(o);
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
        tick(countdownSeconds);
        await control("countdown", o);
        for (let n = countdownSeconds; n; n--) {
          await sleep(1000);
          tick(n - 1);
        }
        setPhase("record");
      } else setPhase("working");
      await control("start", { ...o, cursor: o.gif && o.cursor });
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
      if (o.finish !== "preview") await finish(o.finish === "copy");
    } catch (e) {
      setPhase("bar");
      fail(String(e));
      try {
        const current: Info = JSON.parse(await control("info"));
        const d = current.displays.find((d) => d.id === o.display) ?? current.displays[0];
        const reset = { ...o, display: d.id, region: full(d) };
        setInfo(current);
        set(reset);
        barDisplay.current = d.id;
        await control("options", reset);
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
        const { mode, displays, quality, cursor, duration, finish } = result;
        const d = displays.find((d) => d.active) ?? displays[0];
        if (!d) throw new Error(t("No display available"));
        const o = {
          display: d.id,
          region: full(d),
          gif: mode.startsWith("gif"),
          quality,
          cursor,
          duration,
          finish,
        };
        barDisplay.current = d.id;
        editDuration(String(duration));
        setInfo(result);
        set(o);
        if (mode === "bar") await control("bar", o);
        else await start(o, mode.endsWith("area"));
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
    if (options && phase === "area" && box?.w && box.h) void start({ ...options, region: box }, false);
  }
  function toggleOptions(open: boolean) {
    if (!options) return;
    const seconds = Math.min(60, Math.max(5, Math.round(Number(duration) || options.duration)));
    set({ ...options, duration: seconds });
    editDuration(String(seconds));
    expand(open);
    if (!open) menu.current?.focus();
    void control(open ? "options" : "bar", { ...options, display: barDisplay.current }).catch((e) =>
      fail(String(e)),
    );
  }
  function dismissError() {
    fail("");
    if (phase === "bar") toggleOptions(false);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.repeat || busy) return;
      if (e.key === "Escape") {
        if (error && options) dismissError();
        else if (expanded) toggleOptions(false);
        else close();
      } else if (e.key === "Enter" && !(e.target as HTMLElement).closest("button,input,select")) confirm();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const cancel = (
    <button title={t("Cancel")} aria-label={t("Cancel")} onClick={close}>
      <X size={17} />
    </button>
  );
  if (!options || !display || !info)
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
          {box ? box.w + " × " + box.h : t("Drag to select a region")}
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
        <div className="cap-tools cap-timer">
          {phase === "record" ? (
            <>
              <i />
              <span>
                {elapsed}s <span className="cap-limit">/ {o.duration}s</span>
              </span>
              <button
                className="cap-stop"
                aria-label={t("Stop recording")}
                title={t("Stop recording")}
                onClick={() => {
                  void control("stop");
                  setPhase("working");
                }}
              >
                <Square fill="currentColor" size={12} />
              </button>
            </>
          ) : phase === "countdown" ? (
            <>
              <span className="cap-countdown" role="timer">
                <svg viewBox="0 0 32 32" aria-hidden="true">
                  <circle cx="16" cy="16" r="14" />
                  <circle cx="16" cy="16" r="14" pathLength="100" style={{ animationDuration: countdownSeconds + "s" }} />
                </svg>
                <strong key={elapsed}>{elapsed}</strong>
              </span>
              <span>{t("Starting GIF…")}</span>
            </>
          ) : (
            <span>{t("Preparing capture…")}</span>
          )}
          {cancel}
        </div>
      </div>
    );
  const seconds = Number(duration);
  const valid = Number.isInteger(seconds) && seconds >= 5 && seconds <= 60;
  return (
    <main className={phase === "preview" ? "cap cap-panel" : "cap cap-bar"}>
      {phase === "preview" && preview ? (
        <>
          <img src={convertFileSrc("preview", "beam-capture")} alt={preview.gif ? "GIF" : "PNG"} />
          <footer>
            <small>
              <b>{preview.gif ? "GIF" : "PNG"}</b>
              <span>{preview.w} × {preview.h} · {(preview.size / 1048576).toFixed(2)} MB</span>
            </small>
            <button disabled={busy} className="cap-discard" onClick={close}>
              <Trash2 size={15} />
              {t("Discard")}
            </button>
            <button disabled={busy} className="cap-save" onClick={() => void finish(false)}>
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
          <div className="cap-row">
            {[false, true].map((gif) => {
              const actions = info.actions.filter((a) => a.startsWith("gif") === gif);
              if (!actions.length) return null;
              const Icon = gif ? Video : Camera;
              const name = gif ? "GIF" : t("Screenshot");
              return (
                <section key={name} aria-label={name}>
                  <strong>
                    <Icon size={14} />
                    {name}
                  </strong>
                  <div>
                    {actions.map((action) => {
                      const area = action.endsWith("area");
                      const title = gif
                        ? area
                          ? t("Record region as GIF")
                          : t("Record display as GIF")
                        : area
                          ? t("Capture region")
                          : t("Capture display");
                      const Target = area ? Crop : Monitor;
                      return (
                        <button
                          key={action}
                          aria-label={title}
                          title={title}
                          disabled={gif && !valid}
                          onClick={() =>
                            void start(
                              {
                                ...o,
                                gif,
                                duration: valid ? seconds : o.duration,
                                region: full(display),
                              },
                              area,
                            )
                          }
                        >
                          <Target size={16} />
                          {area ? t("Region") : t("Display")}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
            <div className="cap-access">
              <button
                ref={menu}
                title={t("Options")}
                aria-label={t("Options")}
                aria-expanded={expanded}
                onClick={() => toggleOptions(!expanded)}
              >
                <SlidersHorizontal size={17} />
              </button>
              {cancel}
            </div>
          </div>
          {expanded && (
            <form
              className="cap-options"
              onSubmit={(e) => {
                e.preventDefault();
                toggleOptions(false);
              }}
            >
              <label>
                {t("Display")}
                <select value={o.display} onChange={(e) => set({ ...o, display: +e.target.value })}>
                  {info.displays.map((d, i) => (
                    <option key={d.id} value={d.id}>
                      {t("Display {0}", i + 1)} · {d.w} × {d.h}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("After capture")}
                <select
                  value={o.finish}
                  onChange={(e) => set({ ...o, finish: e.target.value as Options["finish"] })}
                >
                  <option value="preview">{t("Preview")}</option>
                  <option value="copy">{t("Copy immediately")}</option>
                  <option value="save">{t("Save As immediately")}</option>
                </select>
              </label>
              {info.actions.some((a) => a.startsWith("gif")) && (
                <>
                  <label>
                    {t("GIF quality")}
                    <select
                      value={o.quality}
                      onChange={(e) => set({ ...o, quality: e.target.value as Options["quality"] })}
                    >
                      <option value="small">{t("Small")} · 640 px</option>
                      <option value="balanced">{t("Balanced")} · 1280 px</option>
                      <option value="high">{t("High")} · 1600 px</option>
                    </select>
                  </label>
                  <div>
                    <label>
                      {t("Duration")}
                      <input
                        aria-label={t("Seconds")}
                        type="number"
                        min={5}
                        max={60}
                        required
                        value={duration}
                        onChange={(e) => editDuration(e.target.value)}
                      />{" "}
                      s
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={o.cursor}
                        onChange={() => set({ ...o, cursor: !o.cursor })}
                      />
                      {t("Include pointer")}
                    </label>
                  </div>
                </>
              )}
              <button className="cap-main" disabled={!valid}>
                {t("Done")}
              </button>
            </form>
          )}
        </>
      )}
      {error && (
        <div className="cap-error" role="alert">
          {error}
          <button onClick={dismissError}>{t("Done")}</button>
        </div>
      )}
    </main>
  );
}
