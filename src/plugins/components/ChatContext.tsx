import { t } from "../../i18n.ts";
import { Dialog } from "@base-ui/react/dialog";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { FileText, X } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { ChatImage, ChatMention, ChatTextFile } from "@beam/plugin-sdk";
import type { MentionOption } from "../../ai/broker";
import type { PluginSession } from "../runtime";

export type AiComposer = { session: RefObject<PluginSession | null>; excluded?: ReadonlySet<string>; pluginId?: string; placeholder?: string };

export function useMentionCatalog(ai: AiComposer | undefined, id: string, needed: boolean, query?: string) {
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
  const [matches, setMatches] = useState<{ query: string; rows: MentionOption[]; error?: boolean }>();
  const plugin = ai?.pluginId;
  const search = query !== undefined && !!plugin && options?.some(option => option.pluginId === plugin);
  useEffect(() => {
    setMatches(undefined);
    if (!search || query === undefined || !session?.current) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const rows = await session.current!.savedItems(id, controller.signal, query);
        if (!controller.signal.aborted) setMatches({ query, rows });
      } catch {
        if (!controller.signal.aborted) setMatches({ query, rows: [], error: true });
      }
    }, query ? 150 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id, plugin, query, search, session, options]);
  const current = search && matches?.query === query ? matches : undefined;
  return { options, error, rows: current?.rows ?? [], searching: search && !current, itemError: current?.error };
}

export function MentionMenu({ id, rows, active, choose, status }: {
  id: string; rows: MentionOption[]; active: number; choose: (option: MentionOption) => void; status: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, rows[active]?.pluginId, rows[active]?.tool, rows[active]?.item?.id]);
  return <div className="ext-mentions" ref={list} id={id} role="listbox" aria-label={t("Saved items and tools")}
    onMouseDown={e => e.preventDefault()}>
    {!rows.length && <div className="ext-mention-status" role="status">{status}</div>}
    {rows.map((item, i) => <div key={item.pluginId + ":" + (item.item ? "item:" + item.item.id : item.tool ?? "")} role="option" aria-selected={i === active}
      id={id + "-" + i} data-group={i > 0 && rows[i - 1].pluginId !== item.pluginId || undefined}
      title={[item.title, item.tool && item.plugin, item.description].filter(Boolean).join(" · ")}
      aria-description={item.description} onClick={() => choose(item)}>
      <strong>{item.title}</strong>
      <span>{item.item ? item.description : item.tool ? item.plugin : t("All actions")}</span>
    </div>)}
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

export function FilePreview({ file, close }: { file: ChatTextFile | ChatImage; close: () => void }) {
  const [actualSize, setActualSize] = useState(false);
  const image = !("text" in file);
  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="ui-dialog-overlay" />
      <Dialog.Popup className="ui-dialog ext-file-preview" data-image={image || undefined}>
        <Dialog.Title><span dir="auto">{file.name}</span>
          {image && <small>{file.width} × {file.height}</small>}
        </Dialog.Title>
        <Dialog.Close className="icon-button" aria-label={t("Close preview")}><X size={16}/></Dialog.Close>
        {image
          ? <div className="ext-image-viewport" tabIndex={actualSize ? 0 : -1}>
              <button type="button" aria-label={actualSize ? t("Fit image to window") : t("Show actual size")}
                data-zoom={actualSize || undefined} onClick={() => setActualSize(!actualSize)}>
                <img src={file.dataUrl} alt={file.name} draggable={false}/>
              </button>
            </div>
          : <pre tabIndex={0} dir="auto">{file.text || t("Empty file")}</pre>}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
