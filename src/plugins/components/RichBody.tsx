import { Component, lazy, memo, Suspense, useId, useMemo, useState, type ReactNode } from "react";
import type { ContentProps } from "./Content";
import { WrapText } from "lucide-react";
import Markdown, { type Components } from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import { common, createLowlight } from "lowlight";
import { t } from "../../i18n.ts";
import { blockKinds, citationLinks, mathDelimiters } from "./markdown";
import { CopyButton } from "./ReaderControls";
import "./reader.css";

const DiagramBlock = lazy(() => import("./DiagramBlock"));
const MathFormula = lazy(() => import("./MathFormula"));
const highlight = createLowlight(common);
const blockLimit = 32768;

function tokens(nodes: ReturnType<typeof highlight.highlight>["children"]): ReactNode {
  return nodes.map((node, i) => {
    if (node.type === "text") return node.value;
    if (node.type !== "element") return null;
    const names = node.properties.className;
    return <span key={i} className={Array.isArray(names) ? names.join(" ") : String(names ?? "")}>
      {tokens(node.children)}
    </span>;
  });
}

const Code = memo(function Code({ source, language, numbers }: { source: string; language?: string; numbers?: boolean }) {
  const [wrap, setWrap] = useState(false);
  const content = useMemo(() => {
    if (!language || source.length > blockLimit || !highlight.registered(language)) return source;
    try {
      return tokens(highlight.highlight(language, source).children);
    } catch {
      return source;
    }
  }, [source, language]);
  return <section className="reader-code">
    <div className="reader-toolbar">
      <span>{language || t("Plain text")}</span>
      {!numbers && <button type="button" onClick={() => setWrap(!wrap)} aria-pressed={wrap}
        aria-label={t("Wrap lines")} title={t("Wrap lines")}><WrapText size={14}/></button>}
      <CopyButton source={source}/>
    </div>
    <pre data-wrap={wrap || undefined}>
      {numbers && <span aria-hidden="true" className="line-numbers">
        {source.split("\n").map((_, i) => i + 1).join("\n")}
      </span>}
      <code>{content}</code>
    </pre>
  </section>;
});

function formula(source: string, display: boolean) {
  const plain = <code>{source}</code>;
  return source.length > 8192 ? plain :
    <Suspense fallback={plain}><MathFormula source={source} display={display}/></Suspense>;
}

const components: Components = {
  img: ({ alt }) => <span>{alt}</span>,
  code: ({ className, children }) => {
    if (className?.includes("math-")) return formula(String(children), className.includes("math-display"));
    return <code>{children}</code>;
  },
  pre: ({ node }) => {
    const child = node?.children[0];
    if (child?.type !== "element") return null;
    const text = child.children[0];
    const classes = child.properties.className;
    const names = Array.isArray(classes) ? classes.map(String) : [];
    const language = names.find(name => name.startsWith("language-"))?.slice(9);
    const value = text?.type === "text" ? text.value : "";
    // The Markdown compiler appends one newline to fenced code.
    const source = names.includes("math-display") ? value : value.replace(/\n$/, "");
    if (child.properties["data-incomplete"] || node?.properties["data-incomplete"]) return <Code source={source}/>;
    if (language?.toLowerCase() === "math") return formula(source, true);
    if (language?.toLowerCase() === "mermaid" && source.length <= blockLimit) {
      return <Suspense fallback={<Code source={source} language={language}/>}>
        <DiagramBlock source={source} key={source}/>
      </Suspense>;
    }
    return <Code source={source} language={language}/>;
  },
};

class ReaderBoundary extends Component<{ children: ReactNode; source: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(prev: { source: string }) {
    if (this.state.failed && prev.source !== this.props.source) this.setState({ failed: false });
  }
  render() {
    return this.state.failed ? <div className="ext-detail-body">{this.props.source}</div> : this.props.children;
  }
}

type MarkdownProps = Omit<ContentProps, "view"> & { body: string };
const MarkdownBody = memo(function MarkdownBody({ body, openLink, citations }: MarkdownProps) {
  const prefix = useId() + "-";
  const renderers = useMemo<Components>(() => ({
    ...components,
    a: ({ id, href, children, title }) => {
      if (citations) {
        const match = href?.match(/^#beam-source-([1-9]\d?)$/);
        const index = match ? Number(match[1]) - 1 : citations.findIndex(source => source.url === href);
        const source = citations[index];
        if (source && openLink) return <button className="reader-citation" type="button" title={source.label + "\n" + source.url}
          aria-label={(index + 1) + " · " + source.label} onClick={() => openLink(source.url)}>
          {match ? index + 1 : children}
        </button>;
      }
      const footnote = href?.startsWith("#" + prefix);
      if (!footnote && (citations || !href || !/^https?:\/\//i.test(href) || !openLink)) return <span>{children}</span>;
      return <button id={id} className="reader-link" type="button" title={title ?? href}
        onClick={() => footnote ? document.getElementById(href!.slice(1))?.scrollIntoView({ block: "nearest" }) : openLink!(href!)}>
        {children}
      </button>;
    },
  }), [openLink, prefix, citations]);
  return <Markdown skipHtml remarkPlugins={[gfm, math, blockKinds, [citationLinks, citations?.length ?? 0]]} components={renderers}
    remarkRehypeOptions={{ clobberPrefix: prefix, footnoteLabel: t("Footnotes") }}>
    {mathDelimiters(body)}
  </Markdown>;
}, (a, b) => a.body === b.body && a.openLink === b.openLink &&
  (a.citations === b.citations || (!!a.citations && a.citations.length === b.citations?.length &&
    a.citations.every(({ url, label }, i) => url === b.citations![i].url && label === b.citations![i].label))));

export default function RichBody({ view, openLink, citations }: ContentProps) {
  const source = view.body ?? "";
  return <ReaderBoundary key={view.bodyFormat} source={source}>
    <div className="rich-body">
      {view.bodyFormat === "code" ? <Code source={source} language={view.language} numbers={view.lineNumbers}/> :
        <MarkdownBody body={source} openLink={openLink} citations={citations}/>}
    </div>
  </ReaderBoundary>;
}
