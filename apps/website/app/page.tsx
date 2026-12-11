import Image from "next/image";
import { FolderSearch, Github, SlidersHorizontal, Sparkles } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { Downloads } from "@/components/downloads";
import { Examples } from "@/components/examples";

const repository = "https://github.com/x21labs/beam";

const highlights = [
  {
    icon: FolderSearch,
    title: "Ready out of the box",
    description: "Indexes installed apps plus Desktop, Documents, and Downloads on macOS and Windows from first launch.",
  },
  {
    icon: SlidersHorizontal,
    title: "Custom search scope",
    description: "Filter by Documents, Text & Code, Images, Media, or Archives—add custom extensions like .sketch, or search all files.",
  },
  {
    icon: Sparkles,
    title: "Calm, native feel",
    description: "Translucent search bar, native macOS menu bar glyph, Dark/Light/System themes, and custom global shortcuts.",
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
          <nav aria-label="Main navigation" className="flex items-center gap-1.5 text-sm font-medium sm:gap-4">
            <a className="hidden rounded px-2 py-2 text-muted-foreground hover:text-foreground sm:inline" href="#features">Examples</a>
            <a aria-label="Beam repository on GitHub" className="grid size-10 shrink-0 place-items-center rounded-md hover:bg-muted" href={repository}><Github size={19} aria-hidden="true" /></a>
            <DownloadButton navbar />
          </nav>
        </div>
      </header>
      <main id="main" className="site-wrap">
        <section aria-labelledby="hero-title" className="hero">
          <div className="hero-intro">
            <h1 id="hero-title">Open apps and files from the keyboard.</h1>
            <p className="hero-description">Press one shortcut, type a name, and hit Enter.</p>
            <DownloadButton />
            <p className="hero-availability">Free and open source <span aria-hidden="true">·</span> macOS and Windows</p>
          </div>
          <figure className="launcher-stage hero-stage">
            <picture className="hero-preview">
              <source media="(max-width: 639px)" srcSet="/launcher/notes-compact.webp" />
              <Image
                src="/launcher/notes.webp"
                alt="A single Beam search for notes returns the Notes app, a Meeting Notes PDF, and a Notes folder."
                width={1152}
                height={688}
                loading="eager"
                fetchPriority="high"
              />
            </picture>
          </figure>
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
