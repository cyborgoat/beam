import { ArrowUpRight, BookOpen } from "lucide-react";
import type { ReactNode } from "react";
import { SiteHeader } from "@/components/site-header";
import { docGroups } from "@/lib/documentation";
import { repository } from "@/lib/site";
import { DocNavigation } from "./tools";
import "./docs.css";

export function DocsShell({ current, children }: { current?: string; children: ReactNode }) {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only">Skip to content</a>
      <SiteHeader />
      <div className="site-wrap docs-shell">
        <DocNavigation>
          <a className="docs-home" href="/docs" aria-current={!current ? "page" : undefined}><BookOpen size={16} /> Documentation</a>
          {docGroups.map(({ title, pages }) => (
            <div key={title}>
              <h2>{title}</h2>
              {pages.map(page => (
                <a key={page.slug} href={"/docs/" + page.slug} aria-current={page.slug === current ? "page" : undefined}>{page.title}</a>
              ))}
            </div>
          ))}
          <a className="docs-source" href={repository}>GitHub repository <ArrowUpRight size={14} /></a>
        </DocNavigation>
        <main id="main" className="min-w-0">{children}</main>
      </div>
    </>
  );
}
