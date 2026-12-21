import { ChevronRight, CirclePlay, FileText, Link2, Puzzle, SlidersHorizontal, Star, Terminal } from "lucide-react";
import { ChatDemo } from "@/components/chat-demo";
import { PluginIcon } from "@/components/plugin-icon";
import { examples } from "@/lib/examples";
import { listSitePlugins } from "@/lib/plugins";
import { DownloadButton } from "@/components/download-button";
import { Downloads } from "@/components/downloads";
import { Examples } from "@/components/examples";
import { FaqSection } from "@/components/faq-section";
import { HeroShowcase } from "@/components/hero-showcase";
import { SettingsOverview } from "@/components/settings-overview";
import { ShortcutsSection } from "@/components/shortcuts-section";
import { SiteHeader } from "@/components/site-header";
import { VersionBadge } from "@/components/version-badge";
import { description, guidePath, pluginGuidePath, pageMetadata, repository, site } from "@/lib/site";
import { StructuredData } from "@/components/structured-data";

export const metadata = pageMetadata("/", "Beam | Desktop launcher for macOS and Windows", description);

const highlights = [
  {
    icon: Star,
    title: "Pin your favorites",
    description: "Choose Pin to Favorites in Actions. Clear the search field to see your pinned apps, files, folders and commands.",
  },
  {
    icon: SlidersHorizontal,
    title: "Customize Beam",
    description: "Change the launcher shortcut in Settings → General. Under Appearance, choose a theme and adjust the launcher’s opacity.",
  },
  {
    icon: Puzzle,
    title: "Shorten a plugin command",
    description: "Set a short alias in a plugin’s Commands tab. Type the alias in Beam and press Enter to run the command.",
  },
  {
    icon: Terminal,
    title: "Open a terminal",
    description: "Select a project folder and choose Open in Terminal. If you select a file, Beam starts the terminal in its parent folder.",
  },
  {
    icon: FileText,
    title: "Check a file’s source",
    description: <>Select a <code>.md</code> file or a source file and press Shift+Space to read the text. Press Enter to open it in your usual app.</>,
  },
  {
    icon: Link2,
    title: "Search websites with Quicklinks",
    description: <>Try <code>wiki lunar eclipse</code> to search Wikipedia in your browser. Add your own shortcuts for sites you use often.</>,
  },
];

export default function Home() {
  const plugins = listSitePlugins().sort((a, b) => Number(b.tools) - Number(a.tools)).slice(0, 3);

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">Skip to content</a>
      <StructuredData data={{
        "@graph": [
          { "@type": "WebSite", name: "Beam", url: site + "/" },
          {
            "@type": "SoftwareApplication",
            "@id": site + "/#app",
            name: "Beam",
            url: site + "/",
            description,
            applicationCategory: "UtilitiesApplication",
            applicationSubCategory: "Desktop launcher",
            operatingSystem: ["macOS", "Windows"],
            isAccessibleForFree: true,
            offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
            license: repository + "/blob/main/LICENSE",
            sameAs: repository,
            publisher: { "@type": "Organization", name: "x21labs", url: "https://www.x21labs.com" },
            image: site + "/beam-icon.png",
            screenshot: examples.map(({ id }) => site + "/examples/" + id + "-poster.webp"),
            downloadUrl: site + "/#download",
            featureList: [...examples, ...highlights].map(feature => feature.title).concat("Built-in AI Chat"),
          },
        ],
      }} />
      <SiteHeader />
      <main id="main" className="site-wrap">
        <section aria-labelledby="hero-title" className="hero">
          <div className="hero-intro">
            <p className="hero-kicker">A desktop launcher for macOS and Windows</p>
            <h1 id="hero-title">One shortcut.<br /> <span>Right to work.</span></h1>
            <p className="hero-description">
              Launch an app, find a file or run a command without leaving the keyboard. Add plugins for the tasks you repeat every day.
            </p>
            <DownloadButton />
            <a href="#features" className="hero-tour min-h-12 items-center gap-2 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-neutral-800">
              <CirclePlay size={17} aria-hidden="true" /> See Beam in action
            </a>
            <p className="hero-availability">
              <VersionBadge /> <span aria-hidden="true">·</span> Free and open source
            </p>
          </div>
          <HeroShowcase />
        </section>
        <section id="features" aria-labelledby="features-title" className="examples-section">
          <Examples />
        </section>
        <section aria-labelledby="tools-title" className="highlights-section">
          <h2 className="section-title mb-8" id="tools-title">A few things to try</h2>
          <div className="highlights-grid">
            {highlights.map(({ icon: Icon, title, description }) => (
              <div key={title} className="highlight-card">
                <span className="highlight-icon" aria-hidden="true"><Icon size={17} /></span>
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            ))}
          </div>
          <a href={guidePath} className="mt-7 inline-block text-sm font-medium underline underline-offset-4">Explore the file search guide →</a>
        </section>
        <section id="ai" aria-labelledby="ai-title" className="plugin-section">
          <div className="self-center">
            <p className="hero-kicker">Built-in AI Chat</p>
            <h2 id="ai-title" className="section-title">Ask a question.<br />Review each edit.</h2>
            <p className="mt-4 max-w-[44ch] leading-7 text-muted-foreground">
              Type <code>ai</code> in the launcher for a quick answer. Open the full chat window to keep working with your own local or hosted model.
            </p>
            <p className="mt-3 max-w-[44ch] leading-7 text-muted-foreground">
              Enable tools to work with plugins. Choose what to share and which edits to apply. Try it with sample tasks.
            </p>
            <a className="mt-6 inline-block text-sm font-medium underline underline-offset-4" href="/docs/ai-chat">Set up AI Chat →</a>
          </div>
          <ChatDemo />
        </section>
        <section aria-labelledby="plugins-title" className="plugin-section">
          <div>
            <h2 id="plugins-title" className="section-title">Plugins</h2>
            <p className="mt-2 max-w-[42ch] text-muted-foreground">Give commands short aliases, then choose which plugins AI Chat can use.</p>
            <a className="mt-6 inline-block text-sm font-medium underline underline-offset-4" href="/plugins">Browse plugins →</a>
          </div>
          {plugins.length > 0 && (
            <ul className="divide-y divide-border border-y border-border">
              {plugins.map(plugin => (
                <li key={plugin.id}>
                  <a href={plugin.detailPath} className="group flex items-center gap-3.5 px-1 py-4">
                    <PluginIcon icon={plugin.icon} src={plugin.iconSrc} small />
                    <div className="min-w-0 flex-1 wrap-anywhere">
                      <h3 className="font-semibold tracking-tight group-hover:underline underline-offset-4">{plugin.name}{plugin.tools && <span className="ml-2 text-xs font-medium tracking-normal text-muted-foreground">AI tools</span>}</h3>
                      {plugin.description && <p className="mt-1 text-sm text-muted-foreground">{plugin.description}</p>}
                    </div>
                    <ChevronRight size={17} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          )}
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
            <p className="mt-2 text-muted-foreground">Choose Apple silicon or Intel for macOS, or the x64 installer for Windows.</p>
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
          <p>
            Beam by <a className="font-medium text-foreground hover:underline" href="https://www.x21labs.com">x21labs</a>
            {" · "}
            <span className="inline-block">
              Created by <a className="font-medium text-foreground hover:underline" href="https://github.com/cyborgoat">@cyborgoat</a>
            </span>
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <a href={guidePath} className="hover:underline">File search guide</a>
            <a href={pluginGuidePath} className="hover:underline">Build a plugin</a>
            <a href="/docs" className="hover:underline">Documentation</a>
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
