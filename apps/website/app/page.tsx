import Image from "next/image";
import { ArrowDown, ArrowUpRight, Command, Github, Search, SlidersHorizontal } from "lucide-react";
import { Downloads } from "@/components/downloads";
import { Button } from "@/components/ui/button";

const repository = "https://github.com/x21labs/beam";
const sections = [
  { icon: Search, title: "Find apps and files", description: "Search app names, filenames, and paths from the same bar. Switch to Apps or Files when you want to narrow the results." },
  { icon: Command, title: "Stay on the keyboard", description: "Press Option + Space on Mac or Alt + Space on Windows. Use the arrow keys to select a result and Enter to open it." },
  { icon: SlidersHorizontal, title: "Make it yours", description: "Choose a shortcut, match your system appearance, and add the folders you want Beam to index in Preferences." },
];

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
            <a className="hidden hover:underline sm:inline" href="#features">Features</a>
            <a aria-label="Beam repository on GitHub" className="grid size-10 place-items-center rounded-md hover:bg-muted" href={repository}><Github size={19} aria-hidden="true" /></a>
            <Button asChild><a href="#download">Download <ArrowDown aria-hidden="true" /></a></Button>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[76rem] px-5 sm:px-9">
        <section aria-labelledby="hero-title" className="pb-15 pt-14 sm:pb-20 sm:pt-20">
          <p className="mb-5 flex items-center gap-2.5 font-mono text-xs tracking-wide text-muted-foreground"><span className="size-1.5 rounded-full bg-foreground" aria-hidden="true" /> macOS and Windows</p>
          <h1 id="hero-title" className="max-w-6xl text-[clamp(2.65rem,9vw,7rem)] leading-[0.97] font-semibold tracking-[-0.065em]">Find anything.<br /> Open it in a keystroke.</h1>
          <p className="mt-6 max-w-lg text-base leading-relaxed text-muted-foreground sm:text-xl">Beam is a keyboard-first launcher for your apps, files, and folders. One shortcut brings them all within reach.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button asChild size="lg"><a href="#download">Download Beam <ArrowDown aria-hidden="true" /></a></Button>
            <Button asChild size="lg" variant="outline"><a href={repository}>View source <ArrowUpRight aria-hidden="true" /></a></Button>
          </div>
          <figure className="mt-11 overflow-hidden rounded-xl border border-border bg-muted sm:mt-16">
            <div className="bg-[#ececeb] bg-[radial-gradient(#bbb_1px,transparent_1px)] bg-size-[20px_20px] px-4 py-8 sm:px-16 sm:py-15">
              <Image src="/beam-search.png" alt="Beam launcher showing a Calculator search result on macOS" width={1392} height={520} sizes="(max-width: 640px) 90vw, 80vw" className="mx-auto h-auto max-h-[32rem] w-full max-w-[52rem] object-contain" loading="eager" />
            </div>
            <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-background px-4 py-3 text-sm text-muted-foreground sm:px-6">
              <span>Beam search with a sample result</span>
              <span>Open Beam with <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">⌥ Space</kbd> on Mac</span>
            </figcaption>
          </figure>
        </section>
        <section id="features" aria-labelledby="features-title" className="border-t border-border py-14 sm:py-20">
          <h2 id="features-title" className="mb-8 text-3xl font-semibold tracking-tight sm:text-5xl">Get to what you need.</h2>
          <div className="grid gap-7 md:grid-cols-3 md:gap-10">
            {sections.map(({ icon: Icon, title, description }) => (
              <div className="border-t border-border pt-5" key={title}>
                <Icon size={22} aria-hidden="true" />
                <h3 className="mt-4 text-lg font-semibold tracking-tight">{title}</h3>
                <p className="mt-2 max-w-sm leading-relaxed text-muted-foreground">{description}</p>
              </div>
            ))}
          </div>
        </section>
        <section id="download" aria-labelledby="download-title" className="border-t border-border py-14 sm:py-20">
          <h2 id="download-title" className="mb-4 text-3xl font-semibold tracking-tight sm:text-5xl">Download Beam</h2>
          <p className="mb-7 text-muted-foreground">Free and open source. Choose the installer for your computer.</p>
          <Downloads />
        </section>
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
