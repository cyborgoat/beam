import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, GitBranch, Link2 } from "lucide-react";
import { notFound } from "next/navigation";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { StarterDemo } from "@/components/starter-demo";
import { ShortcutsSection } from "@/components/shortcuts-section";
import { docPages } from "@/lib/documentation";
import { docLink, readArticle } from "@/lib/docs-content";
import { pageMetadata, repository } from "@/lib/site";
import { DocsShell } from "./shell";
import { CodeBlock } from "./tools";

export function articleMetadata(slug: string) {
  const page = docPages.find(item => item.slug === slug);
  if (!page) notFound();
  return pageMetadata(page.path, page.title + " | Beam documentation", page.description);
}

export function Article({ slug }: { slug: string }) {
  const index = docPages.findIndex(page => page.slug === slug);
  const page = docPages[index];
  if (!page) notFound();
  const { source, headings, introLine } = readArticle(page);
  const previous = docPages[index - 1];
  const next = docPages[index + 1];
  const sourceUrl = repository + "/blob/main/docs/" + page.file;
  const contents = headings.filter(h => h.level === 2).map(h => <a key={h.id} href={"#" + h.id}>{h.title}</a>);

  const heading: Components["h2"] = ({ node, children }) => {
    const section = headings.find(h => h.line === node?.position?.start.line);
    const Tag = section?.level === 3 ? "h3" : "h2";
    return (
      <Tag id={section?.id}>
        {children}
        {section && <a className="docs-anchor" href={"#" + section.id} aria-label={"Link to " + section.title}><Link2 size={16} /></a>}
      </Tag>
    );
  };
  return (
    <DocsShell current={slug}>
      <div className="docs-reading">
        <article className="min-w-0">
          <nav aria-label="Breadcrumb" className="docs-breadcrumb">
            <a href="/docs">Documentation</a><ChevronRight size={14} />{page.group}
          </nav>
          <h1>{page.title}</h1>
          <details className="docs-outline-mobile">
            <summary>On this page <ChevronDown size={15} /></summary>
            {contents}
          </details>
          <div className="docs-prose">
            <Markdown
              remarkPlugins={[remarkGfm]}
              components={{
                h1: () => null,
                h2: heading,
                h3: heading,
                p: ({ node, children }) => {
                  const intro = introLine !== undefined && node?.position?.start.line === introLine;
                  return <>
                    <p>{children}</p>
                    {intro && slug === "build-a-plugin" && <div id="demo"><StarterDemo /></div>}
                    {intro && slug === "shortcuts" && <ShortcutsSection compact />}
                  </>;
                },
                a: ({ href, children }) => <a href={docLink(href ?? "")}>{children}</a>,
                table: ({ children }) => <div className="docs-table" tabIndex={0}><table>{children}</table></div>,
                pre: ({ children, node }) => {
                  const code = node?.children[0];
                  if (code?.type === "element" && String(code.properties.className).includes("language-mermaid")) {
                    return <a className="docs-diagram" href={sourceUrl}><GitBranch size={18} /> View the architecture diagram on GitHub</a>;
                  }
                  return <CodeBlock>{children}</CodeBlock>;
                },
              }}
            >{source}</Markdown>
          </div>
          <div className="docs-feedback">
            <a href={sourceUrl}>View source on GitHub</a>
            <a href={repository + "/edit/main/docs/" + page.file}>Edit this page</a>
          </div>
          <nav aria-label="Related guides" className="docs-pager">
            <a href={previous?.path ?? "/docs"}>
              <small><ArrowLeft size={14} /> Previous</small>{previous?.title ?? "Documentation"}
            </a>
            {next && <a href={next.path}><small>Next <ArrowRight size={14} /></small>{next.title}</a>}
          </nav>
        </article>
        <nav className="docs-outline" aria-label="On this page">
          <h2>On this page</h2>
          {contents}
        </nav>
      </div>
    </DocsShell>
  );
}
