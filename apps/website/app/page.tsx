import Image from "next/image";
import { ArrowUpRight, Github } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { Downloads } from "@/components/downloads";
import { Examples } from "@/components/examples";
import { Button } from "@/components/ui/button";

const repository = "https://github.com/x21labs/beam";

export default function Home() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-white focus:p-3">Skip to content</a>
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="mx-auto flex h-17 max-w-[76rem] items-center justify-between gap-4 px-5 sm:px-9">
          <a href="/" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <Image src="/beam-icon.png" width={28} height={28} alt="" /> Beam
          </a>
          <nav aria-label="Main navigation" className="flex items-center gap-3 text-sm font-medium sm:gap-6">
            <a className="hidden hover:underline sm:inline" href="#features">Examples</a>
            <a aria-label="Beam repository on GitHub" className="grid size-10 place-items-center rounded-md hover:bg-muted" href={repository}><Github size={19} aria-hidden="true" /></a>
            <DownloadButton navbar />
          </nav>
        </div>
      </header>
      <main id="main">
        <section aria-labelledby="hero-title" className="beam-hero">
          <div className="mx-auto grid max-w-[76rem] justify-items-center px-5 pt-14 pb-8 text-center sm:px-9 sm:pt-[4.5rem] sm:pb-10">
            <div className="hero-intro">
              <p className="hero-copy mb-4 font-mono text-xs tracking-wide">macOS and Windows</p>
              <h1 id="hero-title" className="max-w-[14ch] text-[clamp(2.8rem,8vw,6.1rem)] leading-[0.98] font-semibold tracking-[-0.07em] text-balance">Find anything in a keystroke.</h1>
              <p className="hero-copy mx-auto mt-5 max-w-md text-base leading-relaxed sm:text-lg">Find and open apps, files, and folders from one keyboard shortcut.</p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <DownloadButton />
                <Button asChild size="lg" variant="outline" className="border-white/25 bg-white/5 text-white hover:bg-white/15 focus-visible:outline-white"><a href={repository}>View source <ArrowUpRight aria-hidden="true" /></a></Button>
              </div>
            </div>
            <figure className="hero-preview mt-7 w-full max-w-[49rem] sm:mt-9">
              <Image src="/beam-search.png" alt="Beam launcher showing a Calculator search result on macOS" width={1392} height={520} sizes="(max-width: 820px) 94vw, 784px" className="h-auto w-full object-contain" loading="eager" />
              <figcaption className="hero-copy mt-2 text-sm">
                Open Beam with <kbd className="rounded border border-white/25 bg-white/10 px-1.5 py-0.5 font-mono text-xs text-white">⌥ Space</kbd> on Mac
              </figcaption>
            </figure>
          </div>
          <div className="hero-horizon" aria-hidden="true" />
        </section>
        <div className="mx-auto max-w-[76rem] px-5 sm:px-9">
          <section id="features" aria-labelledby="features-title" className="pt-6 pb-14 sm:pt-9 sm:pb-20">
            <h2 id="features-title" className="text-3xl font-semibold tracking-tight sm:text-5xl">Get to what you need.</h2>
            <p className="mt-3 mb-7 max-w-2xl leading-relaxed text-muted-foreground">One search bar for the apps you use, the files you work on, and the shortcuts that get you there.</p>
            <Examples />
          </section>
          <section id="download" aria-labelledby="download-title" className="border-t border-border py-14 sm:py-20">
            <h2 id="download-title" className="mb-4 text-3xl font-semibold tracking-tight sm:text-5xl">Download Beam</h2>
            <p className="mb-7 text-muted-foreground">Free and open source. Choose the installer for your computer.</p>
            <Downloads />
          </section>
        </div>
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-[76rem] flex-wrap items-center justify-between gap-4 px-5 py-7 text-sm text-muted-foreground sm:px-9">
          <p>Beam by <a className="font-medium text-foreground hover:underline" href="https://www.x21labs.com">x21labs</a></p>
          <div className="flex gap-5"><a href={repository} className="hover:underline">Source</a><a href={`${repository}/issues`} className="hover:underline">Report an issue</a><a href={`${repository}/blob/main/LICENSE`} className="hover:underline">MIT License</a></div>
        </div>
      </footer>
    </>
  );
}
