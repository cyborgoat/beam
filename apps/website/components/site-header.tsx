import Image from "next/image";
import { Github, TriangleAlert } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { installGuidePath, repository } from "@/lib/site";

export function SiteHeader() {
  return (
    <>
      <aside aria-label="Development notice" className="border-b border-amber-200 bg-amber-50 text-amber-950">
        <div className="site-wrap flex items-baseline justify-center gap-2 py-2.5 text-sm">
          <TriangleAlert size={15} aria-hidden="true" className="shrink-0 self-start mt-0.5" />
          <p>
            <strong className="font-semibold">Beam is under development.</strong>{" "}
            The Mac app isn’t notarized and the Windows installer is unsigned.{" "}
            <a href={installGuidePath} className="whitespace-nowrap font-medium underline underline-offset-3">Installation guide</a>
          </p>
        </div>
      </aside>
      <Navigation />
    </>
  );
}

function Navigation() {
  return (
    <header className="site-header">
      <div className="site-wrap flex h-16 items-center justify-between gap-3">
        <a href="/" className="flex items-center gap-2 text-[1.125rem] font-semibold tracking-tight">
          <Image src="/beam-icon.png" width={28} height={28} alt="" /> Beam
        </a>
        <nav aria-label="Main navigation" className="flex items-center gap-1.5 text-sm font-medium sm:gap-2">
          <a href="/#features" className="nav-link">Features</a>
          <a href="/plugins" className="text-sm font-medium hover:underline max-[359px]:hidden">Plugins</a>
          <a href="/docs" className="px-1.5 py-2 hover:underline">Docs</a>
          <a href="/#shortcuts" className="nav-link">Shortcuts</a>
          <a href="/#faq" className="nav-link">FAQ</a>
          <a aria-label="Beam repository on GitHub" className="hidden size-10 shrink-0 place-items-center rounded-md hover:bg-muted min-[460px]:grid" href={repository}>
            <Github size={19} aria-hidden="true" />
          </a>
          <DownloadButton navbar />
        </nav>
      </div>
    </header>
  );
}
