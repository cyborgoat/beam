import { t } from "../../i18n.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { shortcuts, type TransformView } from "@beam/plugin-sdk";
import { Choices } from "../../ui/choices";
import { formatShortcut } from "../../shortcuts";
import type { splitControls } from "../transformControls";
import { Button } from "../../ui/controls";
import { ignoreKey } from "../../useLauncherFocus";
import { Content } from "../components/Content";
import { InlineAction } from "../components/InlineAction";
import { Status, type Dispatch, type Run } from "../components/ViewTools";

export default function TransformBody({ view, run, dispatch, acknowledgedEvent, openLink, panes, back, onControlChange }: {
  panes: ReturnType<typeof splitControls>;
  back: ReactNode;
  onControlChange: (id: string, value: string) => void;
  view: TransformView; run: Run; dispatch: Dispatch; acknowledgedEvent: number; openLink?: (url: string) => void;
}) {
  const [edit, setEdit] = useState<{ value: string; id: number }>();
  const value = edit && edit.id > acknowledgedEvent ? edit.value : view.value;
  const timer = useRef<number>(undefined);
  const [size, setSize] = useState(50);
  const split = view.layout === "split";
  useEffect(() => () => clearTimeout(timer.current), [view.debounceMs]);
  useEffect(() => {
    if (edit && acknowledgedEvent >= edit.id && edit.value !== view.value) clearTimeout(timer.current);
  }, [edit, view.value, acknowledgedEvent]);

  function schedule(text: string) {
    clearTimeout(timer.current);
    if (view.debounceMs !== undefined) timer.current = window.setTimeout(() => submit(text), view.debounceMs);
  }

  function submit(text: string) {
    clearTimeout(timer.current);
    dispatch({ type: "transform_submit", value: text });
  }

  const between = panes?.between;
  const largeText = split && Math.max(value.length, view.result.body?.length ?? 0) <= 120;
  return <div className="ext-transform" data-split={split} data-paired={!!panes}
    data-large={largeText || undefined} role="group" aria-label={view.title}>
    <div className="ext-source" style={{ flexBasis: size + "%" }}>
      {panes && <div className="ext-pane-heading">
        {back}
        <Choices {...panes.input} onChange={next => onControlChange(panes.input.id, next)} />
      </div>}
      <textarea autoFocus dir="auto" aria-label={t("Input")} value={value} placeholder={view.placeholder ?? t("Enter text…")}
        onCompositionStart={() => clearTimeout(timer.current)}
        onCompositionEnd={e => schedule(e.currentTarget.value)}
        onChange={e => {
          const text = e.target.value;
          const id = dispatch({ type: "transform_change", value: text });
          if (id !== undefined) setEdit({ value: text, id });
          if (!(e.nativeEvent as InputEvent).isComposing) schedule(text);
        }}
        onKeyDown={e => {
          if (ignoreKey(e) || e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
          e.preventDefault();
          if (!e.repeat) submit(value);
        }} />
      <div className="ext-inline-actions">
        <Button variant="ghost" onClick={() => submit(value)} title={t("Run now")}>
          {t("Run")} <kbd>{formatShortcut(shortcuts.submit)}</kbd>
        </Button>
      </div>
    </div>
    <div className="ext-divider-track">
      <div className="ext-divider" role="separator" tabIndex={0} aria-label={t("Resize input")}
        aria-orientation={split ? "vertical" : "horizontal"} aria-valuenow={size} aria-valuemin={20} aria-valuemax={80}
        onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={e => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const rect = e.currentTarget.closest(".ext-transform")!.getBoundingClientRect();
          const ratio = split ? (e.clientX - rect.x) / rect.width : (e.clientY - rect.y) / rect.height;
          setSize(Math.max(20, Math.min(80, Math.round(ratio * 100))));
        }}
        onKeyDown={e => {
          if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
          e.preventDefault();
          setSize(Math.max(20, Math.min(80, size + (["ArrowLeft", "ArrowUp"].includes(e.key) ? -5 : 5))));
        }} />
      {between && <InlineAction action={between.action} disabled={between.disabled} run={run} />}
    </div>
    <div className="ext-output">
      {panes && <div className="ext-pane-heading">
        <Choices {...panes.result} onChange={next => onControlChange(panes.result.id, next)} />
      </div>}
      <div className="ext-scroll" role="region" aria-label={t("Result")} dir="auto">
        {view.result.body ? <Content view={view.result} openLink={openLink} /> :
          !view.status && <span className="ext-result-placeholder">{t("Result")}</span>}
        {view.status && <Status status={view.status} />}
      </div>
      {!!view.resultActions?.length && <div className="ext-inline-actions">
        {view.resultActions.map(action => <InlineAction key={action.id} action={action} run={run} />)}
      </div>}
    </div>
  </div>;
}
