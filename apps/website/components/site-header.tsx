import Image from "next/image";
import { Github } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { repository } from "@/lib/site";

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="site-wrap flex h-16 items-center justify-between gap-3">
        <a href="/" className="flex items-center gap-2 text-[1.125rem] font-semibold tracking-tight">
          <Image src="/beam-icon.png" width={28} height={28} alt="" /> Beam
        </a>
        <nav aria-label="Main navigation" className="flex items-center gap-1.5 text-sm font-medium sm:gap-2">
          <a href="/#features" className="nav-link">Features</a>
          <a href="/plugins" className="text-sm font-medium hover:underline">Plugins</a>
          <a href="/#shortcuts" className="nav-link">Shortcuts</a>
          <a href="/#faq" className="nav-link">FAQ</a>
          <a aria-label="Beam repository on GitHub" className="hidden size-10 shrink-0 place-items-center rounded-md hover:bg-muted min-[370px]:grid" href={repository}>
            <Github size={19} aria-hidden="true" />
          </a>
          <DownloadButton navbar />
        </nav>
      </div>
    </header>
  );
}
