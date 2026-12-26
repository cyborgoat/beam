import { t } from "../../i18n.ts";
import { Component, useMemo, useState, type ReactNode } from "react";
import type { RichContent } from "@beam/plugin-sdk";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { common, createLowlight } from "lowlight";

const highlight = createLowlight(common);
function tokens(nodes: ReturnType<typeof highlight.highlight>["children"]): ReactNode {
  return nodes.map((node, i) =>
    node.type === "text" ? (
      node.value
    ) : node.type === "element" ? (
      <span key={i} className={String(node.properties.className ?? "")}>
        {tokens(node.children)}
      </span>
    ) : null,
  );
}

function Code({ source, language, numbers }: { source: string; language?: string; numbers?: boolean }) {
  const [feedback, setFeedback] = useState(t("Copy"));
  const content = useMemo(() => {
    if (!language || source.length > 32768 || !highlight.registered(language)) return source;
    try {
      return tokens(highlight.highlight(language, source).children);
    } catch {
      return source;
    }
  }, [source, language]);
  return (
    <section className="reader-code">
      <div>
        <span>{language || t("Plain text")}</span>
        <button
          type="button"
          onClick={() =>
            navigator.clipboard.writeText(source).then(
              () => setFeedback(t("Copied")),
              () => setFeedback(t("Copy failed")),
            )
          }
        >
          {feedback}
        </button>
      </div>
      <pre>
        {numbers && (
          <span aria-hidden="true" className="line-numbers">
            {source
              .split("\n")
              .map((_, i) => i + 1)
              .join("\n")}
          </span>
        )}
        <code>{content}</code>
      </pre>
    </section>
  );
}

class ReaderBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p role="alert">{t("Unable to display this document.")}</p> : this.props.children;
  }
}

export default function RichBody({ view, openLink }: { view: RichContent; openLink?: (url: string) => void }) {
  return (
    <ReaderBoundary key={view.bodyFormat}>
      <div className="rich-body">
        {view.bodyFormat === "code" ? (
          <Code source={view.body ?? ""} language={view.language} numbers={view.lineNumbers} />
        ) : (
          <Markdown
            skipHtml
            remarkPlugins={[gfm]}
            components={{
              img: ({ alt }) => <span>{alt}</span>,
              a: ({ href, children }) =>
                href && /^https?:\/\//i.test(href) && openLink ? (
                  <button className="text-button" type="button" title={href} onClick={() => openLink(href)}>
                    {children}
                  </button>
                ) : (
                  <span>{children}</span>
                ),
              pre: ({ node }) => {
                const child = node?.children[0];
                if (child?.type !== "element") return null;
                const text = child.children[0];
                return (
                  <Code
                    source={text?.type === "text" ? text.value : ""}
                    language={String(child.properties.className ?? "").match(/language-([\w+-]+)/)?.[1]}
                  />
                );
              },
            }}
          >
            {view.body}
          </Markdown>
        )}
      </div>
    </ReaderBoundary>
  );
}
