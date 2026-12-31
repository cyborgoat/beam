import { imageBase64, pastedImages } from "../../imageFiles";
import { FilePreview } from "./FilePreview";
import { label, t } from "../../i18n.ts";
import { ArrowUp, LoaderCircle, Paperclip, Square } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChatImage, ChatMention, ChatView, ChatTextFile } from "@beam/plugin-sdk";
import { commands } from "../../bindings";
import type { Entry, Level } from "../../ai/mentionPicker";
import { changeText, fileAccept, insertMention, mentionQuery, readAttachments, recordUsage, unavailable, type ChatDraft, type Drafts } from "../../ai/chatDraft";
import { imageBudget, imageBytes, textBytes } from "../../../packages/ai-chat/src/images";
import { ignoreKey } from "../../useLauncherFocus";
import { Button } from "../../ui/controls";
import { InlineAction } from "./InlineAction";
import { FileChips, ImageChips, MentionMenu, MentionText, useMentionCatalog, useMentionPicker, type AiComposer } from "./ChatContext";
import type { Dispatch, Run } from "./ViewTools";

async function prepareImage(file: File) {
  const data = await imageBase64(file);
  return commands.prepareChatImage(data);
}

export function ChatPrompt({ view, run, dispatch, lockButton, drafts, initialDraft, ai, onDirty, onCompose }: {
  onDirty: (id?: string) => void;
  onCompose?: (composing: boolean) => void;
  view: ChatView; run: Run; dispatch: Dispatch; lockButton?: ReactNode;
  drafts: Drafts; initialDraft?: ChatDraft; ai?: AiComposer;
}) {
  const id = view.sessions?.activeId ?? view.navigationKey ?? "";
  const [draft, setDraft] = useState<ChatDraft>(() => initialDraft ?? drafts.get(id) ?? { text: "" });
  const [range, setRange] = useState<ReturnType<typeof mentionQuery>>();
  const [preview, setPreview] = useState<ChatTextFile | ChatImage>();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const preparing = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const listId = useId();
  const { stopAction } = view;
  const { text, textFiles = [], images = [], mentions = [] } = draft;
  const catalog = useMentionCatalog(ai, id, !!range || !!mentions.length);
  const pickerState = useMentionPicker(ai, id, catalog.options, range?.query);
  const { entries: options, index } = pickerState;
  const [stale, setStale] = useState<ChatMention>();
  const [checking, setChecking] = useState(false);
  const validation = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => validation.current?.abort(), [id, ai?.excluded]);
  const missing = (stale && mentions.includes(stale) ? stale : undefined) ??
    (catalog.options && mentions.find(m => !catalog.options?.some(o => o.pluginId === m.pluginId)));
  const overLimit = imageBytes(images) > (view.remainingImageBytes ?? imageBudget);
  const canSend = !!(text.trim() || (ai && images.length));
  const blocked = checking || !!missing || (!!mentions.length && !catalog.options) || reading || overLimit;
  const [dragging, setDragging] = useState(false);
  const canAttach = !!ai;
  const dirty = !!(text || textFiles.length || images.length || reading);
  useLayoutEffect(() => {
    onDirty(dirty ? id : undefined);
  }, [dirty, id, onDirty]);

  useEffect(() => {
    if (initialDraft && id) {
      setDraft(initialDraft);
      drafts.set(id, initialDraft);
    }
  }, [drafts, id, initialDraft]);

  function edit(next: ChatDraft, submitted = false) {
    const hasContent = !!(next.text || next.textFiles?.length || next.images?.length);
    // Keep the space reserved until the worker renders the submitted prompt.
    if (!submitted) onCompose?.(hasContent);
    if (id) {
      if (hasContent) drafts.set(id, next);
      else drafts.delete(id);
    }
    setError("");
    validation.current?.abort();
    setStale(undefined);
    setDraft(next);
  }

  async function attach(files: File[]) {
    if (!files.length || preparing.current || checking) return;
    preparing.current = true;
    setError("");
    setReading(true);
    setRange(undefined);
    try {
      const added = await readAttachments(files, draft, prepareImage);
      if (input.current) {
        const latest = drafts.get(id) ?? { text: "" };
        edit({ ...latest, textFiles: [...(latest.textFiles ?? []), ...added.textFiles],
          images: [...(latest.images ?? []), ...added.images] });
        input.current.focus();
      }
    } catch (reason) {
      setError(label(reason instanceof Error ? reason.message : String(reason)));
    } finally {
      preparing.current = false;
      setReading(false);
    }
  }

  const addFiles = useRef(attach);
  addFiles.current = attach;
  useEffect(() => {
    const chat = input.current?.closest<HTMLElement>(".ext-chat");
    if (!canAttach || !chat) return;
    function drag(event: DragEvent) {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDragging(event.type !== "drop");
      if (event.type === "drop") void addFiles.current(Array.from(event.dataTransfer.files));
    }
    function leave(event: DragEvent) {
      if (!chat?.contains(event.relatedTarget as Node | null)) setDragging(false);
    }
    chat.addEventListener("dragover", drag);
    chat.addEventListener("dragleave", leave);
    chat.addEventListener("drop", drag);
    return () => {
      chat.removeEventListener("dragover", drag);
      chat.removeEventListener("dragleave", leave);
      chat.removeEventListener("drop", drag);
    };
  }, [canAttach]);

  function clearQuery() {
    if (!range) return;
    const end = range.start + 1;
    edit(changeText(draft, text.slice(0, end) + text.slice(range.end)));
    setRange({ start: range.start, end, query: "" });
    requestAnimationFrame(() => input.current?.setSelectionRange(end, end));
  }

  function go(level: Level) {
    pickerState.go(level);
    clearQuery();
  }

  function back() {
    if (!pickerState.canBack) return setRange(undefined);
    pickerState.back();
    clearQuery();
  }

  function choose({ open, option }: Entry) {
    if (!option) return open && go(open);
    if (!range) return;
    const result = insertMention(draft, range, option);
    edit(result.draft);
    setRange(undefined);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(result.caret, result.caret);
    });
  }

  const status = catalog.error ? t("Couldn’t load tools.") : !catalog.options ? t("Finding tools…")
    : !catalog.options.length ? t("No enabled integrations. Check Tools.") : pickerState.error ? t("Couldn’t load items.")
    : pickerState.loading ? t("Finding items…") : t("No matching items or tools");
  return <>
    {dragging && <div className="ext-file-drop">{t("Drop images or text files here")}</div>}
    {preview && <FilePreview file={preview} close={() => setPreview(undefined)} />}
    {ai && /\bhttps?:\/\//i.test(text) && <small className="ai-link-hint">{t("Beam reads up to five public HTTPS links on send and saves page text with this chat.")}</small>}
    {!!(textFiles.length || images.length || reading) && <div className="ext-draft-files">
      <div className="ext-draft-items">
        {!!images.length && <ImageChips images={images} preview={i => setPreview(images[i])}
          remove={i => edit({ ...draft, images: images.filter((_, n) => n !== i) })} />}
        {!!textFiles.length && <FileChips files={textFiles} preview={i => setPreview(textFiles[i])}
          remove={i => edit({ ...draft, textFiles: textFiles.filter((_, n) => n !== i) })} />}
      </div>
      <small role="status">{reading ? t("Preparing attachments…") : images.length
        ? t("Sent to your vision model and saved with this chat. Animations use the first frame.")
        : t("Sent to your model and saved with this chat.")}</small>
    </div>}
    {(error || missing || overLimit) && <div role="alert" className="ext-file-error">
      {missing ? <>{missing.item ? t("This saved item changed or is unavailable. Select it again") : t("{0} is unavailable. Check Tools", text.slice(missing.start, missing.end))} {t("or")}{" "}
        <button type="button" className="text-button" onClick={() =>
          edit(changeText(draft, text.slice(0, missing.start) + text.slice(missing.end)))}>{t("remove mention")}</button>.</>
        : overLimit ? t("Image limit reached. Remove images or start a new chat.") : error}
    </div>}
    <div className="ext-compose-row" data-ai={!!ai || undefined}>
      {range && <MentionMenu id={listId} picker={pickerState} choose={choose} back={back} go={go} status={status} />}
      {view.attachAction && <InlineAction action={{ ...view.attachAction, icon: view.attachAction.icon ?? "paperclip" }} run={run} />}
      <form className="ext-prompt" data-dirty={dirty || undefined}
        data-reading={reading || undefined} onSubmit={async event => {
          event.preventDefault();
          if (!canSend || stopAction || blocked || preparing.current) return;
          const context = ai && (mentions.length || textFiles.length || images.length)
            ? { mentions, textFiles, ...(images.length && { images }) } : undefined;
          if (ai && view.remainingBytes !== undefined && textBytes({ text, context }) > view.remainingBytes) {
            setError(t("This message is too large for the remaining chat. Remove files or start a new chat."));
            return;
          }
          const saved = mentions.filter(m => m.item);
          const actions = mentions.filter(m => m.tool);
          if (saved.length || actions.length) {
            const controller = validation.current = new AbortController();
            setChecking(true);
            setError("");
            try {
              if (actions.length) {
                const tools = await ai?.session.current?.mentionCatalog(id, controller.signal, actions.map(m => m.pluginId));
                if (controller.signal.aborted) return;
                const invalid = unavailable(actions, tools ?? []);
                if (invalid) { setStale(invalid); return; }
              }
              const groups = [...new Set(saved.map(m => m.pluginId))];
              for (const pluginId of groups) {
                const refs = saved.filter(m => m.pluginId === pluginId);
                const page = await ai?.session.current?.mentionPage(id, controller.signal, pluginId, {
                  ids: [...new Set(refs.map(m => m.item!.id))],
                });
                if (controller.signal.aborted) return;
                const invalid = unavailable(refs, page?.rows ?? []);
                if (invalid) { setStale(invalid); return; }
              }
            } catch {
              if (!controller.signal.aborted) setError(t("Couldn’t verify saved items. Try again."));
              return;
            } finally {
              setChecking(false);
            }
          }
          recordUsage(mentions);
          if (ai?.moveOnSend) return ai.moveOnSend();
          dispatch({ type: "chat_submit", value: text, ...(context && { context }) });
          setRange(undefined);
          edit({ text: "" }, true);
          input.current?.focus();
        }}>
        {ai && <>
          <input hidden type="file" multiple ref={picker} accept={fileAccept} onChange={event => {
            void attach(Array.from(event.target.files ?? []));
            event.target.value = "";
          }} />
          <button type="button" className="icon-button ext-attach" title={t("Attach images or text files")} aria-label={t("Attach images or text files")}
            disabled={reading || checking} onClick={() => picker.current?.click()}>
            {reading ? <LoaderCircle className="spin" size={16}/> : <Paperclip size={16}/>}
          </button>
        </>}
        <div className="ext-message-input">
          {!!mentions.length && <div className="ext-mention-mirror" dir="auto" aria-hidden ref={mirror}>
            <MentionText text={text} mentions={mentions} />
          </div>}
          <textarea ref={input} readOnly={checking} data-session-id={id} autoFocus dir="auto" aria-label={t("Message")} placeholder={ai?.placeholder ?? view.placeholder ?? t("Message…")}
            aria-autocomplete={ai ? "list" : undefined} aria-controls={range ? listId : undefined}
            aria-activedescendant={options.length ? listId + "-" + index : undefined}
            rows={Math.min(5, text.split("\n").length)} value={text}
            onPaste={event => {
              if (!ai) return;
              const files = pastedImages(event.clipboardData);
              if (!files.length) return;
              event.preventDefault();
              void attach(files);
            }}
            onBlur={() => setRange(undefined)}
            onScroll={e => { if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop; }}
            onSelect={e => {
              const field = e.currentTarget;
              if (range && (field.selectionStart !== range.end || field.selectionEnd !== range.end)) setRange(undefined);
            }}
            onChange={e => {
              const field = e.currentTarget;
              const next = changeText(draft, field.value);
              edit(next);
              const query = ai && !(e.nativeEvent as InputEvent).isComposing ? mentionQuery(field.value, field.selectionStart) : undefined;
              setRange(query && !next.mentions?.some(m => m.start === query.start) ? query : undefined);
              pickerState.first();
            }}
            onKeyDown={e => {
              if (ignoreKey(e) || checking) return;
              const field = e.currentTarget;
              if (e.key === "Backspace" && !e.altKey && !e.metaKey && !e.ctrlKey && field.selectionStart === field.selectionEnd) {
                const token = mentions.find(m => m.end === field.selectionEnd);
                if (token) {
                  e.preventDefault();
                  field.setSelectionRange(token.start, token.end);
                  return;
                }
              }
              if (range && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
                const current = options[index];
                const backKey = !range.query && pickerState.canBack && (e.key === "ArrowLeft" || e.key === "Backspace");
                const browse = e.key === "ArrowRight" && current?.open;
                if (backKey || browse || ["Escape", "Enter", "ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(e.key)) {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") pickerState.move(e.key === "ArrowDown" ? 1 : -1);
                  else if (e.repeat) return;
                  // A typed @phrase can be literal text. Dismissing it must preserve the draft.
                  else if (e.key === "Escape" && range.query) setRange(undefined);
                  else if (e.key === "Escape" || backKey) back();
                  else if (browse) go(browse);
                  else if (e.key === "PageUp") pickerState.previous?.();
                  else if (e.key === "PageDown") pickerState.next?.();
                  else if (current) choose(current);
                  return;
                }
              }
              if (e.key !== "Enter" || e.shiftKey) return;
              e.preventDefault();
              if (!e.repeat && !range) e.currentTarget.form?.requestSubmit();
            }} />
        </div>
        {stopAction ? <Button type="button" aria-label={stopAction.label} title={stopAction.label}
          onClick={() => { run(stopAction); input.current?.focus(); }}>
          <Square size={12} fill="currentColor" />
        </Button> : <Button type="submit" aria-label={t("Send")} disabled={!canSend || blocked}><ArrowUp size={17} /></Button>}
      </form>
      {lockButton}
    </div>
  </>;
}
