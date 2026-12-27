import { label, t } from "../../i18n.ts";
import { ArrowUp, LoaderCircle, Paperclip, Square } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChatImage, ChatMention, ChatView, ChatTextFile } from "@beam/plugin-sdk";
import { commands } from "../../bindings";
import type { MentionOption } from "../../ai/broker";
import { changeText, fileAccept, insertMention, isImage, mentionQuery, readAttachments, recordUsage, searchOptions, unavailable, type ChatDraft, type Drafts } from "../../ai/chatDraft";
import { imageBudget, imageBytes, textBytes } from "../../../packages/ai-chat/src/images";
import { ignoreKey } from "../../useLauncherFocus";
import { Button } from "../../ui/controls";
import { InlineAction } from "./InlineAction";
import { FileChips, FilePreview, ImageChips, MentionMenu, MentionText, useMentionCatalog, type AiComposer } from "./ChatContext";
import type { Dispatch, Run } from "./ViewTools";

async function prepareImage(file: File) {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reader.onabort = () => reject(Error(t("Could not read image.")));
    reader.readAsDataURL(file);
  });
  return commands.prepareChatImage(data);
}

export function ChatPrompt({ view, run, dispatch, lockButton, drafts, initialDraft, ai, onDirty }: {
  onDirty: (id?: string) => void;
  view: ChatView; run: Run; dispatch: Dispatch; lockButton?: ReactNode;
  drafts: Drafts; initialDraft?: ChatDraft; ai?: AiComposer;
}) {
  const id = view.sessions?.activeId ?? view.navigationKey ?? "";
  const [draft, setDraft] = useState<ChatDraft>(() => initialDraft ?? drafts.get(id) ?? { text: "" });
  const [range, setRange] = useState<ReturnType<typeof mentionQuery>>();
  const [active, setActive] = useState(0);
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
  const catalog = useMentionCatalog(ai, id, !!range || !!mentions.length, range?.query);
  const options = range && catalog.options ? searchOptions([...catalog.rows, ...catalog.options], range.query, ai?.pluginId) : [];
  const index = Math.min(active, Math.max(0, options.length - 1));
  const [stale, setStale] = useState<ChatMention>();
  const [checking, setChecking] = useState(false);
  const validation = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => validation.current?.abort(), [id, ai?.excluded]);
  const missing = (stale && mentions.includes(stale) ? stale : undefined) ??
    (catalog.options && unavailable(mentions.filter(m => !m.item), catalog.options));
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

  function edit(next: ChatDraft) {
    if (id) {
      if (next.text || next.textFiles?.length || next.images?.length) drafts.set(id, next);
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

  function choose(option: MentionOption) {
    if (!range) return;
    const result = insertMention(draft, range, option);
    edit(result.draft);
    setRange(undefined);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(result.caret, result.caret);
    });
  }

  const status = catalog.searching ? t("Finding items…") : catalog.itemError ? t("Couldn’t load items.") : catalog.error ? t("Couldn’t load tools.") : !catalog.options ? t("Finding tools…")
    : !catalog.options.length ? t("No enabled integrations. Check Tools.") : t("No matching items or tools");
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
    <div className="ext-compose-row">
      {range && <MentionMenu id={listId} rows={options} active={index} choose={choose} status={status} />}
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
          if (saved.length) {
            const controller = validation.current = new AbortController();
            setChecking(true);
            setError("");
            try {
              const groups = [...new Set(saved.map(m => m.pluginId))];
              for (const pluginId of groups) {
                const refs = saved.filter(m => m.pluginId === pluginId);
                const rows = await ai?.session.current?.savedItems(id, controller.signal, "", {
                  pluginId, ids: refs.map(m => m.item!.id),
                });
                if (controller.signal.aborted) return;
                const invalid = unavailable(refs, rows ?? []);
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
          dispatch({ type: "chat_submit", value: text, ...(context && { context }) });
          setRange(undefined);
          edit({ text: "" });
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
              const files = Array.from(event.clipboardData.files).filter(isImage);
              if (!files.length) {
                for (const item of Array.from(event.clipboardData.items)) {
                  const file = item.kind === "file" && item.getAsFile();
                  if (file && isImage(file)) files.push(file);
                }
              }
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
              setActive(0);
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
              if (catalog.searching && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); return; }
              if (range && (e.key === "Escape" || (options.length && ["ArrowUp", "ArrowDown", "Enter", "Tab"].includes(e.key) && !e.shiftKey))) {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape") setRange(undefined);
                else if (e.key === "ArrowUp" || e.key === "ArrowDown") setActive((index + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
                else if (!e.repeat) choose(options[index]);
                return;
              }
              if (e.key !== "Enter" || e.shiftKey) return;
              e.preventDefault();
              if (!e.repeat && !(range && !catalog.options)) e.currentTarget.form?.requestSubmit();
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
