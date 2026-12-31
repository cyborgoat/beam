import { t } from "../../i18n.ts";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, FileText, Folder, Layers, X, Zap } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ChatImage, ChatMention, ChatTextFile } from "@beam/plugin-sdk";
import type { MentionOption } from "../../ai/broker";
import { pickerPage, type Entry, type Level, type PickerPage, type Position } from "../../ai/mentionPicker";
import type { PluginSession } from "../runtime";

export type AiComposer = { moveOnSend?: () => void; session: RefObject<PluginSession | null>; excluded?: ReadonlySet<string>; pluginId?: string; placeholder?: string };

export function useMentionCatalog(ai: AiComposer | undefined, id: string, needed: boolean) {
  const [options, setOptions] = useState<MentionOption[]>();
  const [error, setError] = useState(false);
  const session = ai?.session;
  useEffect(() => {
    if (!needed || !session?.current) {
      setOptions(undefined);
      return;
    }
    let controller: AbortController | undefined;
    let active = true;
    function refresh() {
      if (!active || !session?.current) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      setOptions(undefined);
      setError(false);
      void session.current.mentionCatalog(id, signal).then(data => {
        if (!signal.aborted) setOptions(data);
      }).catch(() => {
        if (!signal.aborted) { setOptions([]); setError(true); }
      });
    }
    refresh();
    const listeners = isTauri() ? ["beam://agent-settings", "beam://plugins-changed"].map(name => listen(name, refresh)) : [];
    return () => {
      active = false;
      controller?.abort();
      for (const stop of listeners) void stop.then(off => off(), () => {});
    };
  }, [needed, session, ai?.excluded, id]);
  return { options, error };
}

export function useMentionPicker(ai: AiComposer | undefined, id: string, sources: MentionOption[] | undefined,
  query: string | undefined) {
  const [path, setPath] = useState<Level[]>([]);
  const [pages, setPages] = useState<Position[]>([]);
  const [active, setActive] = useState(0);
  const session = ai?.session;
  const initial = sources?.find(p => p.pluginId === ai?.pluginId)?.pluginId;
  const [result, setResult] = useState<{ page?: PickerPage; error?: boolean }>();
  const level = path.at(-1);
  const position = pages.at(-1);
  // Clear the previous row before a second Enter can pick it during a lookup.
  useLayoutEffect(() => {
    setResult(undefined);
    setActive(0);
    if (query === undefined || !sources || !session?.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const page = await pickerPage(session.current!, id, signal, sources,
          level ?? { source: initial }, query, position ?? {});
        if (!signal.aborted) setResult({ page });
      } catch {
        if (!signal.aborted) setResult({ error: true });
      }
    }, query && !position ? 150 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id, sources, initial, query, level, position, session]);

  useEffect(() => {
    if (query === undefined) {
      setPath([]);
      setPages([]);
    }
  }, [query, id]);
  const page = result?.page;
  const entries = page?.entries ?? [];
  const index = Math.min(active, Math.max(0, entries.length - 1));
  const canBack = !!(page?.source || (level ? level.source : initial));
  function back() {
    setPages([]);
    if (path.length > 1) setPath(path.slice(0, -1));
    else setPath([{}]);
  }
  return {
    page, entries, index, error: result?.error, loading: !result, back,
    canBack,
    move(delta: number) { if (entries.length) setActive((index + delta + entries.length) % entries.length); },
    go(to: Level) {
      setPages([]);
      if (!to.source) setPath([{}]);
      else if (!to.folder && !to.section) setPath([to]);
      else setPath([...(level?.source === to.source ? path : [{ source: to.source }]), to]);
    },
    first() { if (pages.length) setPages([]); },
    previous: pages.length ? () => setPages(pages.slice(0, -1)) : undefined,
    next: page?.next ? () => setPages([...pages, page.next!]) : undefined,
  };
}

const icons = { folder: Folder, source: Layers, item: FileText, action: Zap };

export function MentionMenu({ id, picker, choose, back, go, status }: {
  id: string; picker: ReturnType<typeof useMentionPicker>; choose: (entry: Entry) => void;
  back: () => void; go: (level: Level) => void; status: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const { entries, index, page, previous, next } = picker;
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index, page]);
  return <div className="ext-mentions" onMouseDown={e => e.preventDefault()}>
    <div className="ext-mention-header">
      {picker.canBack && !page?.home && <button type="button" title={t("Back")} onClick={back}><ChevronLeft size={15}/></button>}
      <strong title={page?.title}>{page?.title ?? status}</strong>
      {page?.source && <button type="button" onClick={() => go({})}>{t("All plugins")}</button>}
      {(previous || next) && <>
        <button type="button" title={t("Previous page")} disabled={!previous} onClick={previous}><ArrowLeft size={14}/></button>
        <button type="button" title={t("Next page")} disabled={!next} onClick={next}><ArrowRight size={14}/></button>
      </>}
    </div>
    <div className="ext-mention-list" ref={list} id={id} role="listbox" aria-label={t("Saved items and tools")}>
      {!entries.length && page && <div className="ext-mention-status" role="status">{status}</div>}
      {entries.map((entry, i) => {
        const Icon = icons[entry.icon];
        const browse = entry.open;
        return <div key={i} role="option" aria-selected={i === index} id={id + "-" + i}
          data-group={i > 0 && entries[i - 1].option?.item && !entry.option || undefined}
          title={[entry.label, entry.option?.description].filter(Boolean).join(" · ")}
          aria-description={entry.detail} onClick={() => choose(entry)}>
          <Icon size={14}/><strong>{entry.label}</strong>
          {entry.detail && <span>{entry.detail}</span>}
          {browse && (entry.option
            ? <button type="button" aria-label={t("Browse {0}", entry.label)} title={t("Browse {0}", entry.label)}
                onClick={e => { e.stopPropagation(); go(browse); }}><ChevronRight size={15}/></button>
            : <ChevronRight size={14}/>)}
        </div>;
      })}
    </div>
  </div>;
}

export function MentionText({ text, mentions }: { text: string; mentions: ChatMention[] }) {
  let offset = 0;
  const parts = mentions.flatMap(({ start, end, item }) => {
    const prefix = text.slice(offset, start);
    offset = end;
    return [prefix, <mark key={start} title={item?.title}>{text.slice(start, end)}</mark>];
  });
  return <>{parts}{text.slice(offset)}</>;
}

export function FileChips({ files, preview, remove }: {
  files: Omit<ChatTextFile, "text">[]; preview: (index: number) => void; remove?: (index: number) => void;
}) {
  return <div className="ext-chat-files">{files.map((file, i) =>
    <div key={i}>
      <button type="button" onClick={() => preview(i)} title={file.name} aria-label={t("Preview ") + file.name}>
        <FileText size={13}/><span dir="auto">{file.name}</span>
        <small>{file.sizeBytes < 1024 ? file.sizeBytes + " B" : Math.ceil(file.sizeBytes / 1024) + " KiB"}</small>
      </button>
      {remove && <button type="button" aria-label={t("Remove ") + file.name} onClick={() => remove(i)}><X size={13}/></button>}
    </div>)}</div>;
}

export function ImageChips({ images, preview, remove }: {
  images: Omit<ChatImage, "dataUrl">[]; preview: (index: number) => void; remove?: (index: number) => void;
}) {
  return <div className="ext-chat-images">{images.map((image, i) =>
    <div key={i}>
      <button type="button" className="ext-image-tile" style={{ aspectRatio: image.width / image.height }} onClick={() => preview(i)}
        title={image.name + " · " + image.width + " × " + image.height} aria-label={t("Preview ") + image.name}>
        <img src={image.thumbnail} alt={image.name} draggable={false} />
      </button>
      {remove && <button type="button" className="ext-image-remove" aria-label={t("Remove ") + image.name}
        onClick={() => remove(i)}><X size={12} strokeWidth={2.4}/></button>}
    </div>)}</div>;
}
