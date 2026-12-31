import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FileText, Paperclip, Pilcrow } from "lucide-react";
import type { WorkspaceListing } from "@beam/plugin-sdk";
import { commands } from "../../bindings";
import { label, t } from "../../i18n";
import { hasImageExtension } from "../../imageFiles";
import { ignoreKey } from "../../useLauncherFocus";
import { ImageTabs } from "../components/WorkspaceImage";
import { DocumentImages, type ImageScope } from "../components/MarkdownImage";
import { blocks, completion, matchingFiles, relativeUrl, type Reference } from "../markdownCompletion";
import { editBody } from "../markdownIndent";
import type { RichEditorHandle } from "./RichMarkdown";

type Trigger = NonNullable<ReturnType<typeof completion>> & { rect: DOMRect };
type Choice = { title: string; text: string; id?: string; caret?: number; file?: Reference; url?: string };

async function references({ pluginId, session, location }: ImageScope) {
  const [raw, attachments] = await Promise.all([
    commands.pluginWorkspace(pluginId, session, { kind: "search", query: "", refresh: false }),
    commands.listWorkspaceAttachments(pluginId, session, location.workspace),
  ]);
  const data: WorkspaceListing | null = JSON.parse(raw);
  if (data?.workspace !== location.workspace) return [];
  const files: Reference[] = data.items.map(({ id, path, modified }) => ({
    id, path: path.replaceAll("\\", "/"), modified, name: path.split(/[\\/]/).at(-1)!, image: hasImageExtension(path),
  }));
  for (const [folder, items] of Object.entries(attachments)) {
    for (const {name, modified} of items) files.push({
      name, path: [folder.replaceAll("\\", "/"), name].filter(Boolean).join("/"),
      modified: (modified ?? 0) * 1000, image: hasImageExtension(name),
    });
  }
  return files;
}

function sourceRect(area: HTMLTextAreaElement, prefix: string) {
  const mirror = document.createElement("div");
  const style = getComputedStyle(area);
  const bounds = area.getBoundingClientRect();
  Object.assign(mirror.style, {
    position: "fixed", visibility: "hidden", boxSizing: "border-box", whiteSpace: "pre-wrap", overflowWrap: "break-word",
    font: style.font, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, padding: style.padding, tabSize: style.tabSize,
    width: area.clientWidth + "px", top: bounds.top - area.scrollTop + "px", left: bounds.left - area.scrollLeft + "px",
  });
  const marker = document.createElement("span");
  marker.textContent = "\u200b";
  mirror.append(prefix, marker);
  document.body.append(mirror);
  const rect = marker.getBoundingClientRect();
  mirror.remove();
  return rect;
}

function Thumbnail({url}: {url: string}) {
  const scope = useContext(DocumentImages)!;
  const [image, setImage] = useState("");
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void commands.previewMarkdownImage(scope.pluginId, scope.session, scope.location, url)
        .then(data => { if (active) setImage(data); }, () => {});
    });
    observer.observe(ref.current!);
    return () => { active = false; observer.disconnect(); };
  }, [scope, url]);
  return <span ref={ref}>{image ? <img src={image} alt="" /> : <Paperclip size={15}/>}</span>;
}

export function useMarkdownMenu(area: RefObject<HTMLTextAreaElement | null>, rich: RefObject<RichEditorHandle | null>,
  source: boolean, scope: ImageScope | undefined, insert: () => void, insertable: boolean, notify?: (error: string) => void) {
  const [trigger, setTrigger] = useState<Trigger>();
  const [files, setFiles] = useState<Reference[]>([]);
  const [index, select] = useState(0);
  const menu = useRef<HTMLDivElement>(null);
  const tabs = useContext(ImageTabs);
  const folder = scope?.location.folder ?? "";
  const linking = trigger?.kind === "link";
  useEffect(() => {
    if (!scope || !linking) return;
    let current = true;
    void references(scope).then(rows => { if (current) setFiles(rows); }, () => { if (current) setTrigger(undefined); });
    return () => { current = false; setFiles([]); };
  }, [linking, scope]);
  useEffect(() => { setTrigger(undefined); }, [source, scope]);
  const dismiss = () => setTrigger(undefined);
  const choices: Choice[] = !trigger ? [] : trigger.kind === "block"
    ? blocks.filter(b => (b.id !== "image" || insertable) &&
      (b.id + " " + b.title + " " + label(b.title)).toLowerCase().includes(trigger.query.toLowerCase()))
    : matchingFiles(files, folder, trigger.query, trigger.media).map(file => {
      const url = relativeUrl(folder, file.path);
      const name = (trigger.label || file.name.replace(/\.(md|markdown)$/i, "")).replace(/[\\[\]]/g, "\\$&");
      return { title: file.name, file, url, text: (trigger.media && file.image ? "!" : "") + "[" + name + "](" + url + ")" };
    });

  function update() {
    const input = area.current;
    if (!input || input.closest("[inert]:not(textarea), [hidden]")) return dismiss();
    let next: Trigger | undefined;
    if (source && document.activeElement === input && input.selectionStart === input.selectionEnd) {
      const prefix = input.value.slice(0, input.selectionStart);
      const token = completion(prefix, input.value.slice(input.selectionEnd));
      if (token) next = { ...token, rect: sourceRect(input, prefix) };
    } else if (!source) {
      const selection = document.getSelection();
      const node = selection?.anchorNode;
      const el = node?.parentElement;
      if (selection?.isCollapsed && node?.nodeType === Node.TEXT_NODE && el?.closest(".markdown-editable") &&
          input.parentElement?.contains(node) && !el.closest("table, pre, code, a")) {
        const offset = selection.anchorOffset;
        const token = completion(node.textContent!.slice(0, offset), node.textContent!.slice(offset));
        if (token && (token.kind !== "block" || el.closest("p")?.textContent === token.raw))
          next = { ...token, rect: selection.getRangeAt(0).getBoundingClientRect() };
      }
    }
    select(0);
    setTrigger(next?.kind === "link" && !scope ? undefined : next);
  }

  function choose(choice: Choice) {
    const input = area.current;
    if (!trigger || !input || !choice) return;
    dismiss();
    if (input.maxLength >= 0 && input.value.length + choice.text.length - trigger.raw.length - trigger.close > input.maxLength) {
      notify?.(t("The link exceeds the document length limit."));
      return;
    }
    if (source) {
      const from = input.selectionStart - trigger.raw.length;
      if (input.value.slice(from, input.selectionStart) !== trigger.raw) return;
      const start = from + (choice.caret ?? choice.text.length);
      editBody(input, { from, to: input.selectionStart + trigger.close, text: choice.text, start, end: start });
    } else if (!rich.current?.complete(trigger.raw, trigger.close, choice.text, choice.id)) return;
    if (choice.id === "image") insert();
  }

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (!trigger || ignoreKey(event)) return;
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return dismiss();
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return dismiss();
    if (event.key === "Escape") dismiss();
    else if (!choices.length) return;
    else if (event.key === "ArrowDown" || event.key === "ArrowUp")
      select((index + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length);
    else if (event.key === "Enter" || event.key === "Tab") choose(choices[index]);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  useLayoutEffect(() => {
    menu.current?.children[index]?.scrollIntoView({block: "nearest"});
  }, [index, trigger]);

  async function follow(url: string) {
    if (!scope) return;
    try {
      const file = (await references(scope)).find(f => relativeUrl(folder, f.path) === url);
      if (!file) throw Error(t("File unavailable."));
      if (file.id && tabs) return tabs.document(file.id, false);
      const path = file.path.split("/");
      path.pop();
      const location = {workspace: scope.location.workspace, folder: path.join(scope.location.folder.includes("\\") ? "\\" : "/")};
      if (file.image && tabs) return tabs.open({ ...location, name: file.name, source: encodeURIComponent(file.name) }, false);
      await commands.revealWorkspaceAttachment(scope.pluginId, scope.session, location, file.name, true);
    } catch (error) { notify?.(label(String(error))); }
  }

  const rect = trigger?.rect;
  const above = rect && (rect.top > 185 || rect.top > innerHeight - rect.bottom);
  const popup = rect && choices.length ? createPortal(
    <div ref={menu} className="markdown-menu" role="listbox" style={{
      left: Math.max(8, Math.min(rect.left, innerWidth - 328)),
      ...(above ? { bottom: innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
      maxHeight: Math.min(246, (above ? rect.top : innerHeight - rect.bottom) - 14),
    }} onMouseDown={e => e.preventDefault()}>
      {choices.map((c, i) => <button type="button" key={c.file?.path ?? c.id} role="option" tabIndex={-1}
        aria-selected={i === index} onClick={() => choose(c)}>
        {c.file?.image ? <Thumbnail url={c.url!}/> : c.file?.id ? <FileText size={16}/> :
          c.file ? <Paperclip size={16}/> : <Pilcrow size={15}/>}
        <span>{c.file ? c.title : label(c.title)}</span>
        <small>{c.file ? c.file.path.slice(0, -c.file.name.length) : c.text.split("\n")[0]}</small>
      </button>)}
    </div>, document.body) : null;
  return { popup, handlers: {
    onCompositionStartCapture: dismiss,
    onInputCapture: (e: React.FormEvent) => { if (!(e.nativeEvent as InputEvent).isComposing) requestAnimationFrame(update); },
    onBlurCapture: dismiss, onPointerDownCapture: dismiss, onKeyDownCapture: keyDown,
    onClickCapture(e: React.MouseEvent) {
      const link = e.target instanceof Element && e.target.closest("a");
      if (!link) return;
      e.preventDefault();
      const url = link.getAttribute("href");
      if (url && !/^(?:[a-z]+:|\/|#)/i.test(url)) void follow(url);
    },
  } };
}
