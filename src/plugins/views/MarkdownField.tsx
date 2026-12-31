import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bold, Code, FileCode2, ImagePlus, Italic, LoaderCircle, Strikethrough, TextCursorInput } from "lucide-react";
import type { FormField, FormView } from "@beam/plugin-sdk";
import { commands, type PluginBundle } from "../../bindings";
import { label, t } from "../../i18n";
import { imageBase64, pastedImages } from "../../imageFiles";
import { errorMessage } from "../../preferences-client";
import { ignoreKey } from "../../useLauncherFocus";
import { editBody, indentBody, listEdit } from "../markdownIndent";
import { DocumentImages } from "../components/MarkdownImage";
import { useMarkdownMenu } from "./MarkdownMenu";
import type { RichEditorHandle } from "./RichMarkdown";

const RichMarkdown = lazy(() => import("./RichMarkdown"));

export type MarkdownHost = { bundle: PluginBundle; tools: HTMLElement | null; notify: (message: string) => void; source?: boolean };
export type InsertImage = { alt: string; url: string };

function imageLink({ alt, url }: InsertImage) {
  const text = alt.replace(/[\\[\]]/g, "\\$&").replace(/\s+/g, " ");
  return "![" + text + "](" + url + ")";
}

export function MarkdownField({ field, view, value, error, host, onChange }: {
  field: Extract<FormField, { kind: "textarea" }>;
  view: FormView;
  value: string;
  error?: string;
  host?: MarkdownHost;
  onChange: (value: string) => void;
}) {
  const [source, setSource] = useState(!!view.sensitiveSession || !host || !!host.source);
  // Keep the live editor's undo history when looking at Source.
  // An actual source edit replaces that history with the new Markdown.
  const [keepEditor, setKeepEditor] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formats, setFormats] = useState<string[]>([]);
  const rich = useRef<RichEditorHandle>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const switchFocus = useRef(false);
  const { workspace, folder, assetFolder } = view.markdownImages ?? {};
  const bundle = host?.bundle;
  const scope = useMemo(() => workspace && folder !== undefined && bundle?.permissions.includes("workspace:read")
    ? { pluginId: bundle.plugin_id, session: bundle.revision, location: { workspace, folder } }
    : undefined, [workspace, folder, bundle]);
  const insertable = !!scope && bundle?.permissions.includes("workspace:write");
  const documentId = view.tab?.documentId;
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (switchFocus.current) {
      switchFocus.current = false;
      if (source) input.current?.focus({ preventScroll: true });
      else input.current?.parentElement?.querySelector<HTMLElement>(".markdown-rich")?.focus({ preventScroll: true });
    }
    return () => { pending.current?.abort(); };
  }, [source, scope, documentId]);

  function toggleSource() {
    switchFocus.current = true;
    setKeepEditor(!source);
    setSource(!source);
  }
  function fallback() {
    host?.notify(t("This document needs Source mode to preserve its Markdown."));
    switchFocus.current = true;
    setKeepEditor(false);
    setSource(true);
  }

  async function insert(files?: File[]) {
    const area = input.current;
    if (!area || !insertable || !scope || pending.current) return;
    const { selectionStart: from, selectionEnd: to, value: original } = area;
    const selection = source ? null : rich.current?.capture();
    if (!source && !selection) return;
    const selected = (selection?.text ?? original.slice(from, to)).trim();
    const controller = pending.current = new AbortController();
    setBusy(true);
    const added: InsertImage[] = [];
    let failure = "";
    try {
      for (const file of files ?? [null]) {
        if (controller.signal.aborted) return;
        if (file && file.size > 8 * 1024 * 1024) throw Error(t("Images must be 8 MiB or smaller."));
        const data = file ? await imageBase64(file) : null;
        if (controller.signal.aborted) return;
        const result = await commands.insertMarkdownImage(scope.pluginId, scope.session, scope.location, assetFolder ?? null, data);
        if (!result) return;
        const { path } = result;
        const name = file?.name || result.name || t("Image");
        const alt = (!added.length && selected) || name.replace(/\.[^.]+$/, "") || t("Image");
        const url = path.split("/").map(encodeURIComponent).join("/").replaceAll("(", "%28").replaceAll(")", "%29");
        added.push({ alt, url });
      }
    } catch (reason) {
      failure = label(errorMessage(reason));
    } finally {
      pending.current = null;
      setBusy(false);
    }
    if (controller.signal.aborted || !area.isConnected) return;
    if (failure) host?.notify(failure);
    if (!added.length) return;
    if (area.value !== original || area.parentElement?.closest("[inert], [hidden]")) {
      host?.notify(t("The document changed. Insert the saved image from the workspace."));
      return;
    }
    const text = added.map(imageLink).join("\n");
    const length = original.length - (selection?.text.length ?? to - from) + text.length;
    if (field.maxLength !== undefined && length > field.maxLength) {
      host?.notify(t("The image link exceeds the document length limit."));
      return;
    }
    if (selection) selection.insert(added);
    else editBody(area, { from, to, text, start: from + text.length, end: from + text.length });
  }

  const menu = useMarkdownMenu(input, rich, source, scope, () => void insert(), !!insertable, host?.notify);
  const sourceLabel = source ? t("Rich text") : t("Source");
  const tools = host?.tools;
  return <DocumentImages.Provider value={scope}>
    {tools && createPortal(<>
      {!source && <div className="markdown-format">
        {([["bold", t("Bold"), Bold], ["italic", t("Italic"), Italic], ["strikethrough", t("Strikethrough"), Strikethrough],
          ["code", t("Inline code"), Code]] as const).map(([format, name, Icon]) =>
          <button type="button" key={format} className="icon-button" title={name} aria-label={name}
            aria-pressed={formats.includes(format)} onMouseDown={e => e.preventDefault()} onClick={() => rich.current?.format(format)}>
            <Icon size={15}/>
          </button>)}
      </div>}
      {insertable && <button type="button" className="icon-button" title={t("Insert Image")} aria-label={t("Insert Image")}
        disabled={busy} onMouseDown={e => e.preventDefault()} onClick={() => void insert()}>
        {busy ? <LoaderCircle size={16} className="spin"/> : <ImagePlus size={16}/>}
      </button>}
      <button type="button" className="toolbar-button markdown-toggle" aria-label={sourceLabel}
        title={sourceLabel} onMouseDown={e => e.preventDefault()} onClick={toggleSource}>
        {source ? <TextCursorInput size={15}/> : <FileCode2 size={15}/>}<span>{sourceLabel}</span>
      </button>
    </>, tools)}
    {menu.popup}
    <div {...menu.handlers} className="ext-field" data-body data-markdown data-source={source || undefined}
      onPasteCapture={event => {
        if (!insertable || (event.target instanceof HTMLTextAreaElement && event.target !== input.current)) return;
        const files = pastedImages(event.clipboardData);
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        void insert(files);
      }}>
      <textarea ref={input} aria-label={field.label} className="ext-textarea" rows={field.rows ?? 3}
        autoComplete={view.sensitiveSession ? "off" : undefined} spellCheck={view.sensitiveSession ? false : undefined}
        maxLength={field.maxLength} placeholder={field.placeholder} value={value} inert={!source}
        onKeyDown={event => {
          if (!["Enter", "Tab"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || ignoreKey(event)) return;
          const area = event.currentTarget;
          const edit = area.selectionStart === area.selectionEnd &&
            listEdit(area.value, area.selectionStart, event.key, event.shiftKey);
          if (!edit && event.key !== "Tab") return;
          event.preventDefault();
          event.stopPropagation();
          if (edit) editBody(area, edit);
          else indentBody(area, event.shiftKey);
        }}
        onChange={event => { setKeepEditor(false); onChange(event.target.value); }} />
      {(!source || keepEditor) && <div className="markdown-rich" hidden={source}
        inert={source} tabIndex={-1} onFocus={e => {
        if (e.target === e.currentTarget) rich.current?.focus();
      }}>
        <Suspense fallback={<div className="ext-markdown-loading" role="status" aria-label={t("Loading…")}>
          <LoaderCircle className="spin" size={22}/></div>}>
          <RichMarkdown ref={rich} value={value} onChange={onChange} onError={fallback} placeholder={field.placeholder}
            label={field.label} setFormats={setFormats} />
        </Suspense>
      </div>}
      {error && <span className="ext-field-error">{error}</span>}
    </div>
  </DocumentImages.Provider>;
}
