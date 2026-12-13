import Image from "next/image";
import { Command, FolderSearch, Github, Monitor, SlidersHorizontal, Sparkles, Terminal } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { Downloads } from "@/components/downloads";
import { Examples } from "@/components/examples";
import { FaqSection } from "@/components/faq-section";
import { HeroShowcase } from "@/components/hero-showcase";
import { SettingsOverview } from "@/components/settings-overview";
import { ShortcutsSection } from "@/components/shortcuts-section";
import { VersionBadge } from "@/components/version-badge";

const repository = "https://github.com/x21labs/beam";

const highlights = [
  {
    icon: FolderSearch,
    title: "Grouped, instant results",
    description: "Fuzzy-searches installed apps plus Desktop, Documents, and Downloads on macOS and Windows—organized into Applications, Folders, Documents, and more with live file watching.",
  },
  {
    icon: Terminal,
    title: "Open in Terminal",
    description: "Press ⇧ ⌘ T (Ctrl Shift T on Windows) to open any folder or file’s directory in Apple Terminal, Windows Terminal, Command Prompt, Alacritty, or Warp.",
  },
  {
    icon: Command,
    title: "Searchable Actions & web search",
    description: "Filter actions by typing with ⌘ K (Ctrl K), jump to Reveal or Copy Path with inline toast confirmation, or hit ⌘ ↵ to search Google and open typed URLs.",
  },
  {
    icon: Monitor,
    title: "Every screen, every Space",
    description: "Summons centered on whichever monitor your cursor is on, and floats cleanly over macOS Spaces and full-screen apps without switching desktops.",
  },
  {
    icon: Sparkles,
    title: "Searchable Settings & themes",
    description: "Compact Settings window with live sidebar search, Dark/Light/System themes, launcher opacity slider, Open at login, and built-in GitHub update checks.",
  },
  {
    icon: SlidersHorizontal,
    title: "Custom scope & hotkeys",
    description: "Track live index counts, toggle preset or custom file extensions like .sketch and .blend, replay the first-run tip, and record your own shortcuts.",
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
          <nav aria-label="Main navigation" className="flex items-center gap-1.5 text-sm font-medium sm:gap-2">
            <a href="#features" className="nav-link">Features</a>
            <a href="#shortcuts" className="nav-link">Shortcuts</a>
            <a href="#faq" className="nav-link">FAQ</a>
            <a aria-label="Beam repository on GitHub" className="grid size-10 shrink-0 place-items-center rounded-md hover:bg-muted" href={repository}><Github size={19} aria-hidden="true" /></a>
            <DownloadButton navbar />
          </nav>
        </div>
      </header>
      <main id="main" className="site-wrap">
        <section aria-labelledby="hero-title" className="hero">
          <div className="hero-intro">
            <h1 id="hero-title">Your desktop, one keystroke away.</h1>
            <p className="hero-description">Apps, files, terminal handoff, actions, and web search—grouped and ready on any screen or Space.</p>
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
        <section id="shortcuts" aria-labelledby="shortcuts-title" className="shortcuts-section">
          <ShortcutsSection />
        </section>
        <section id="settings" aria-labelledby="settings-title" className="settings-section">
          <SettingsOverview />
        </section>
        <section id="download" aria-labelledby="download-title" className="download-section">
          <div>
            <h2 id="download-title" className="section-title">Download Beam</h2>
            <p className="mt-2 text-muted-foreground">Choose the installer for your computer.</p>
            <p className="mt-3"><VersionBadge prefix="Latest release" /></p>
          </div>
          <Downloads />
        </section>
        <section id="faq" aria-labelledby="faq-title" className="faq-section">
          <FaqSection />
        </section>
      </main>
      <footer className="site-wrap">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border py-6 text-sm text-muted-foreground">
          <p>Beam by <a className="font-medium text-foreground hover:underline" href="https://www.x21labs.com">x21labs</a></p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <a href="#faq" className="hover:underline">FAQ</a>
            <a href={`${repository}/releases`} className="hover:underline">Releases</a>
            <a href={repository} className="hover:underline">Source</a>
            <a href={`${repository}/issues`} className="hover:underline">Report an issue</a>
            <a href={`${repository}/blob/main/LICENSE`} className="hover:underline">MIT License</a>
          </div>
        </div>
      </footer>
    </>
  );
}
