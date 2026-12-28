import {
  addComposerChild$, addExportVisitor$, addImportVisitor$, addLexicalNode$, addMdastExtension$, addSyntaxExtension$, addToMarkdownExtension$,
  codeBlockPlugin, createActiveEditorSubscription$, defaultSvgIcons, headingsPlugin, linkPlugin, listsPlugin, markdownShortcutPlugin,
  MDXEditor, quotePlugin, realmPlugin, tablePlugin, thematicBreakPlugin, useCodeBlockEditorContext,
  type CodeBlockEditorProps, type MDXEditorMethods,
} from "@mdxeditor/editor";
import {
  $createTabNode, $getRoot, $getSelection, $isElementNode, $isRangeSelection, $isTabNode,
  $isTextNode, $setSelection, COMMAND_PRIORITY_HIGH,
  DecoratorNode, FORMAT_TEXT_COMMAND, HISTORY_PUSH_TAG, INDENT_CONTENT_COMMAND, KEY_TAB_COMMAND,
  OUTDENT_CONTENT_COMMAND, type LexicalEditor, type NodeKey, type SerializedLexicalNode, type TextFormatType,
} from "lexical";
import { GripHorizontal, Plus } from "lucide-react";
import { lazy, Suspense, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type ReactElement, type Ref, type RefObject } from "react";
import type { Image } from "mdast";
import { mathFromMarkdown, mathToMarkdown, type InlineMath, type Math as DisplayMath } from "mdast-util-math";
import { math } from "micromark-extension-math";
import { label as translate, t } from "../../i18n";
import DiagramBlock from "../components/DiagramBlock";
import { highlightCode } from "../components/highlightCode";
import { MarkdownImage } from "../components/MarkdownImage";
import { CopyButton } from "../components/ReaderControls";
import { indentBody } from "../markdownIndent";
import type { InsertImage } from "./MarkdownField";
import TableMenus from "./TableMenus";
import "@mdxeditor/editor/style.css";
import "../components/reader.css";
import "./richMarkdown.css";

const MathFormula = lazy(() => import("../components/MathFormula"));
const icons = {
  ...defaultSvgIcons,
  more_horiz: <GripHorizontal size={14}/>,
  add_row: <Plus size={14}/>,
  add_column: <Plus size={14}/>,
};
type Embed = Image | DisplayMath | InlineMath;

// A Markdown URL must never become a browser request, even briefly during editor import.
class EmbedNode extends DecoratorNode<ReactElement> {
  __embed: Embed;
  constructor(embed: Embed, key?: NodeKey) { super(key); this.__embed = embed; }
  static getType() { return "markdown-embed"; }
  static clone(node: EmbedNode) { return new EmbedNode(node.__embed, node.__key); }
  static importJSON(data: SerializedLexicalNode & { embed: Embed }) { return new EmbedNode(data.embed); }
  exportJSON() { return { ...super.exportJSON(), type: EmbedNode.getType(), version: 1, embed: this.__embed }; }
  createDOM() { return document.createElement(this.isInline() ? "span" : "div"); }
  updateDOM() { return false; }
  isInline() { return this.__embed.type !== "math"; }
  decorate() {
    const item = this.__embed;
    if (item.type === "image")
      return <MarkdownImage source={item.url} alt={item.alt ?? ""} title={item.title ?? undefined} />;
    const raw = <code>{item.value}</code>;
    return item.value.length > 8192 ? raw :
      <Suspense fallback={raw}><MathFormula source={item.value} display={item.type === "math"} /></Suspense>;
  }
}

const embeds = realmPlugin({
  init(realm) {
    realm.pub(addSyntaxExtension$, math());
    realm.pub(addMdastExtension$, mathFromMarkdown());
    realm.pub(addToMarkdownExtension$, mathToMarkdown());
    realm.pub(addLexicalNode$, EmbedNode);
    realm.pub(addImportVisitor$, {
      testNode: node => node.type === "image" || node.type === "inlineMath" || node.type === "math",
      visitNode({ mdastNode, actions }) {
        actions.addAndStepInto(new EmbedNode(mdastNode as Embed));
      },
    });
    realm.pub(addExportVisitor$, {
      testLexicalNode: (node): node is EmbedNode => node instanceof EmbedNode,
      visitLexicalNode({ lexicalNode, mdastParent, actions }) {
        if (lexicalNode instanceof EmbedNode) actions.appendToParent(mdastParent, lexicalNode.__embed);
      },
    });
  },
});

function CodeInput({ code, language, editor, diagram }: {
  code: string; language: string; editor: RefObject<HTMLTextAreaElement | null>; diagram: boolean;
}) {
  const colors = useRef<HTMLElement>(null);
  const highlighted = useMemo(() => highlightCode(code, language), [code, language]);
  const { setCode } = useCodeBlockEditorContext();

  // Lexical publishes changes after the input event. A controlled value would
  // briefly restore the previous text and move the caret to the end on each edit.
  useLayoutEffect(() => {
    const field = editor.current;
    if (field && field.value !== code) field.value = code;
  }, [code, editor]);

  function syncScroll() {
    const field = editor.current;
    if (field && colors.current) colors.current.style.translate = `${-field.scrollLeft}px ${-field.scrollTop}px`;
  }
  useLayoutEffect(syncScroll, [highlighted]);
  return <div className="code-input">
    {highlighted && <pre aria-hidden="true"><code ref={colors}>{highlighted}</code></pre>}
    <textarea ref={editor} aria-label={diagram ? t("Mermaid source") : language || t("Plain text")}
      spellCheck={false} defaultValue={code} autoFocus={diagram}
      wrap={highlighted ? "off" : undefined} onScroll={syncScroll}
      rows={Math.min(18, code.split("\n").length)} onChange={e => setCode(e.target.value)}
      onKeyDown={event => {
        if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          indentBody(event.currentTarget, event.shiftKey);
        }
      }}/>
  </div>;
}

function CodeEditor({ code, language, focusEmitter }: CodeBlockEditorProps) {
  const diagram = language?.toLowerCase() === "mermaid";
  const button = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    focusEmitter.subscribe(() => (editor.current ?? button.current)?.focus());
  }, [focusEmitter]);
  const input = <CodeInput code={code} language={language} editor={editor} diagram={diagram}/>;
  if (diagram) return <DiagramBlock source={code} editor={{ button, input }}/>;
  return <div className="reader-code" contentEditable={false}>
    <div className="reader-toolbar">
      <span>{language || t("Plain text")}</span>
      <CopyButton source={code}/>
    </div>
    {input}
  </div>;
}

export type RichEditorHandle = {
  focus(): void;
  format(format: TextFormatType): void;
  capture(): { text: string; insert(images: InsertImage[]): void } | undefined;
};

const formats = ["bold", "italic", "strikethrough", "code"] as const;

function indentRichText(event: KeyboardEvent, editor: LexicalEditor) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return false;
  event.preventDefault();
  if (selection.isCollapsed() && !event.shiftKey) {
    selection.insertNodes([$createTabNode()]);
    return true;
  }
  // Lexical's generic paragraph indent only changes CSS. Store actual tabs
  // in plain blocks, and let the list plugin handle structural nesting.
  const blocks = new Set(selection.getNodes().map(node => node.getTopLevelElement()));
  if ([...blocks].some(node => node?.getType() === "list")) {
    editor.dispatchCommand(event.shiftKey ? OUTDENT_CONTENT_COMMAND : INDENT_CONTENT_COMMAND, undefined);
    return true;
  }
  for (const block of blocks) {
    if (!$isElementNode(block)) continue;
    const first = block.getFirstChild();
    if (!event.shiftKey) block.splice(0, 0, [$createTabNode()]);
    else if ($isTabNode(first)) first.remove();
    else if ($isTextNode(first)) {
      const leading = first.getTextContent().match(/^(?:\t| {1,4})/);
      if (leading) first.spliceText(0, leading[0].length, "");
    }
  }
  return true;
}

export default function RichMarkdown({ value, onChange, onError, ref, placeholder, label, setFormats }: {
  value: string; onChange(value: string): void; onError(): void; ref: Ref<RichEditorHandle>;
  placeholder?: string; label: string; setFormats(formats: string[]): void;
}) {
  const api = useRef<MDXEditorMethods>(null);
  const active = useRef<LexicalEditor | null>(null);
  const last = useRef(value);
  const plugins = useMemo(() => [
    headingsPlugin(), listsPlugin(), quotePlugin(), thematicBreakPlugin(), tablePlugin(),
    linkPlugin({ disableAutoLink: true }), embeds(),
    codeBlockPlugin({ codeBlockEditorDescriptors: [{ priority: 0, match: () => true, Editor: CodeEditor }] }),
    markdownShortcutPlugin(),
    realmPlugin({
      init(realm) {
        realm.pub(addComposerChild$, TableMenus);
        realm.pub(createActiveEditorSubscription$, (editor: LexicalEditor) => {
          active.current = editor;
          let previous = "";
          const off = editor.registerUpdateListener(({ editorState }) => editorState.read(() => {
            const selection = $getSelection();
            if (!$isRangeSelection(selection)) return;
            const next = formats.filter(format => selection.hasFormat(format));
            if (previous !== next.join()) { previous = next.join(); setFormats(next); }
          }));
          const tab = editor.registerCommand(KEY_TAB_COMMAND, indentRichText, COMMAND_PRIORITY_HIGH);
          return () => { off(); tab(); if (active.current === editor) active.current = null; };
        });
      },
    })(),
  ], [setFormats]);

  useImperativeHandle(ref, () => ({
    focus: () => api.current?.focus(undefined, { defaultSelection: "rootEnd", preventScroll: true }),
    format: format => active.current?.dispatchCommand(FORMAT_TEXT_COMMAND, format),
    capture() {
      const editor = active.current;
      if (!editor) return;
      const range = editor.getEditorState().read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection) ? { selection: selection.clone(), text: selection.getTextContent() } : undefined;
      });
      return {
        text: range?.text ?? "",
        insert(images) {
          if (!editor.getRootElement()?.isConnected) return;
          editor.update(() => {
            if (range) $setSelection(range.selection);
            else $getRoot().selectEnd();
            const selection = $getSelection();
            if ($isRangeSelection(selection)) selection.insertNodes(images.map(image =>
              new EmbedNode({ type: "image", ...image })));
          }, { tag: HISTORY_PUSH_TAG });
          editor.focus();
        },
      };
    },
  }), []);
  useLayoutEffect(() => {
    if (last.current !== value) {
      last.current = value;
      api.current?.setMarkdown(value);
    }
  }, [value]);
  useEffect(() => {
    if (document.activeElement?.classList.contains("markdown-rich") &&
        document.activeElement.contains(active.current?.getRootElement() ?? null)) {
      api.current?.focus(undefined, { defaultSelection: "rootEnd", preventScroll: true });
    }
  }, []);
  return <MDXEditor ref={api} plugins={plugins} markdown={value} trim={false} suppressHtmlProcessing
    contentEditableClassName="rich-body markdown-editable" placeholder={placeholder}
    iconComponentFor={name => icons[name]}
    translation={(key, fallback) => {
      if (key === "contentArea.editableMarkdown") return label;
      return key.startsWith("table.") ? translate(fallback) : fallback;
    }}
    toMarkdownOptions={{ bullet: "-", listItemIndent: "one", fences: true }}
    onError={() => queueMicrotask(onError)}
    onChange={(markdown, initial) => {
      // Loading, switching modes, or receiving a worker acknowledgement must
      // never promote a temporary tab or save a normalized copy of the file.
      if (initial || markdown === last.current) return;
      last.current = markdown;
      onChange(markdown);
    }} />;
}
