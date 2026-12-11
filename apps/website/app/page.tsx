import Image from "next/image";
import { Command, FolderSearch, Globe, SlidersHorizontal, Github } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { Downloads } from "@/components/downloads";
import { Examples } from "@/components/examples";
import { HeroShowcase } from "@/components/hero-showcase";
import { VersionBadge } from "@/components/version-badge";

const repository = "https://github.com/x21labs/beam";

const highlights = [
  {
    icon: FolderSearch,
    title: "Grouped, instant results",
    description: "Indexes installed apps plus Desktop, Documents, and Downloads on macOS and Windows—organized into Applications, Documents, Folders, and more.",
  },
  {
    icon: Globe,
    title: "Pinned web search & URLs",
    description: "Every query keeps a pinned Search Web row at the bottom—press ⌘ Enter (Ctrl Enter on Windows) to search Google or open a typed URL directly.",
  },
  {
    icon: Command,
    title: "Searchable Actions & shortcuts",
    description: "Press ⌘ K (Ctrl K on Windows) to filter actions by typing, or jump straight to Reveal (⇧ ⌘ R) and Copy Path (⇧ ⌘ C).",
  },
  {
    icon: SlidersHorizontal,
    title: "Custom scope, ready from launch",
    description: "Start with an interactive first-run tip, filter preset or custom file types in Preferences, switch Dark/Light/System themes, and record your own global shortcut.",
  },
];

export default function Home() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">Skip to content</a>
      <header className="site-header">
        <div className="site-wrap flex h-16 items-center justify-between gap-3">
          <a href="/" className="flex items-center gap-2 text-[1.125rem] font-semibold tracking-tight">
            <Image src="/beam-icon.png" width={28} height={28} alt="" /> Beam
          </a>
          <nav aria-label="Main navigation" className="flex items-center gap-1.5 text-sm font-medium sm:gap-3">
            <a aria-label="Beam repository on GitHub" className="grid size-10 shrink-0 place-items-center rounded-md hover:bg-muted" href={repository}><Github size={19} aria-hidden="true" /></a>
            <DownloadButton navbar />
          </nav>
        </div>
      </header>
      <main id="main" className="site-wrap">
        <section aria-labelledby="hero-title" className="hero">
          <div className="hero-intro">
            <h1 id="hero-title">Your desktop, one keystroke away.</h1>
            <p className="hero-description">Apps, files, actions, and web search—grouped and ready before you lift your hands.</p>
            <DownloadButton />
            <p className="hero-availability">
              <VersionBadge /> <span aria-hidden="true">·</span> Free and open source <span aria-hidden="true">·</span> macOS and Windows
            </p>
          </div>
          <HeroShowcase />
        </section>
        <section id="features" aria-labelledby="features-title" className="examples-section">
          <Examples />
        </section>
        <section aria-label="Highlights" className="highlights-section">
          <div className="highlights-grid">
            {highlights.map(({ icon: Icon, title, description }) => (
              <div key={title} className="highlight-card">
                <span className="highlight-icon" aria-hidden="true"><Icon size={17} /></span>
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            ))}
          </div>
        </section>
        <section id="download" aria-labelledby="download-title" className="download-section">
          <div>
            <h2 id="download-title" className="section-title">Download Beam</h2>
            <p className="mt-2 text-muted-foreground">Choose the installer for your computer.</p>
            <p className="mt-3"><VersionBadge prefix="Latest release" /></p>
          </div>
          <Downloads />
        </section>
      </main>
      <footer className="site-wrap">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border py-6 text-sm text-muted-foreground">
          <p>Beam by <a className="font-medium text-foreground hover:underline" href="https://www.x21labs.com">x21labs</a></p>
          <div className="flex flex-wrap gap-x-5 gap-y-2"><a href={repository} className="hover:underline">Source</a><a href={`${repository}/issues`} className="hover:underline">Report an issue</a><a href={`${repository}/blob/main/LICENSE`} className="hover:underline">MIT License</a></div>
        </div>
      </footer>
    </>
  );
}
