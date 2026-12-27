import { translator, type LanguageProps, localizedPath, type Locale } from "@/lib/i18n";
import { ChevronRight, FileText, Link2, Play, Puzzle, SlidersHorizontal, Star, Terminal } from "lucide-react";
import { AiShowcase } from "@/components/ai-showcase";
import { BeamAIIcon } from "@/components/beam-ai-icon";
import { getAiDemos } from "@/lib/ai-demos";
import { BeamAiBadge, PluginIcon } from "@/components/plugin-icon";
import { getExamples } from "@/lib/examples";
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

export function metadataFor(locale: Locale) {
  const t = translator(locale);
  return pageMetadata(localizedPath("/", locale), t("Beam | Desktop launcher for macOS and Windows"), t(description));
}

export function Home({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const examples = getExamples(t);
  const aiDemos = getAiDemos(t);
  const highlights = [
    {
      icon: Star,
      title: t("Pin your favorites"),
      description: t("Choose Pin to Favorites in Actions. Clear the search field to see your pinned apps, files, folders and commands."),
    },
    {
      icon: SlidersHorizontal,
      title: t("Customize Beam"),
      description: t("Change the launcher shortcut in Settings → General. Under Appearance, choose a theme and adjust the launcher’s opacity."),
    },
    {
      icon: Puzzle,
      title: t("Shorten a plugin command"),
      description: t("Set a short alias in a plugin’s Commands tab. Type the alias in Beam and press Enter to run the command."),
    },
    {
      icon: Terminal,
      title: t("Open a terminal"),
      description: t("Select a project folder and choose Open in Terminal. If you select a file, Beam starts the terminal in its parent folder."),
    },
    {
      icon: FileText,
      title: t("Preview a file"),
      description: t("Press Shift+Space to check a PDF, image or text file. For videos, press Enter to open your default player."),
    },
    {
      icon: Link2,
      title: t("Search the web"),
      description: t("Type a search or a web address. Press Command+Enter on Mac or Ctrl+Enter on Windows to open it in your browser."),
    },
  ];
  const plugins = listSitePlugins().sort((a, b) => Number(b.tools) - Number(a.tools)).slice(0, 3);

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">{t("Skip to content")}</a>
      <StructuredData data={{
        "@graph": [
          { "@type": "WebSite", name: "Beam", inLanguage: locale, url: site + localizedPath("/", locale) },
          {
            "@type": "SoftwareApplication",
            "@id": site + localizedPath("/#app", locale),
            name: "Beam",
            url: site + localizedPath("/", locale),
            description: t(description),
            applicationCategory: "UtilitiesApplication",
            applicationSubCategory: t("Desktop launcher"),
            operatingSystem: ["macOS", "Windows"],
            isAccessibleForFree: true,
            offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
            license: repository + "/blob/main/LICENSE",
            sameAs: repository,
            publisher: { "@type": "Organization", name: "x21labs", url: "https://www.x21labs.com" },
            image: site + "/beam-icon.png",
            screenshot: [
              site + "/launcher/beam-demo-poster.webp",
              ...examples.map(({ id }) => site + "/examples/" + id + "-poster.webp"),
              ...aiDemos.map(({ id }) => site + "/ai/" + id + "-poster.webp"),
            ],
            downloadUrl: site + localizedPath("/#download", locale),
            featureList: [
              ...examples.map(example => example.title),
              ...aiDemos.map(demo => "Beam AI · " + demo.title),
              ...highlights.map(feature => feature.title),
            ],
          },
        ],
      }} />
      <SiteHeader locale={locale} />
      <main id="main" className="site-wrap">
        <section aria-labelledby="hero-title" className="hero">
          <div className="hero-intro">
            <p className="hero-kicker">{t("A desktop launcher for macOS and Windows")}</p>
            <h1 id="hero-title">{t("Find a file.")}<br /> <span>{t("See inside.")}</span></h1>
            <p className="hero-description">
              {t("Press Option+Space on Mac or Alt+Space on Windows. Type part of a filename, flip through a PDF and copy its path, all from the launcher.")}
            </p>
            <div className="hero-actions">
              <DownloadButton locale={locale} />
              <a href="/launcher/beam-demo.mp4" className="watch-tour"><Play size={15} fill="currentColor" aria-hidden="true" /> {t("Watch the tour")}</a>
            </div>
            <p className="hero-availability">
              <VersionBadge locale={locale} /> <span aria-hidden="true">·</span> {t("Free and open source")}
            </p>
          </div>
          <HeroShowcase locale={locale} />
        </section>
        <section id="ai" aria-labelledby="ai-title" className="ai-section">
          <div>
            <p className="ai-label"><BeamAIIcon size={26} />Beam AI <span className="ai-badge">{t("Built in")}</span></p>
            <h2 className="section-title" id="ai-title">{t("Turn a webpage into a task list.")}</h2>
            <p className="ai-intro">{t("Paste a public checklist and ask what’s unfinished. Follow a link to check the deadline, then mention a task plugin with @. Review the proposed tasks and open the list right from chat.")}</p>
            <p className="ai-note">{t("These videos use sample data and scripted AI replies. To try it in Beam, connect a model and install a plugin with the Beam AI tag.")}</p>
            <a className="ai-guide" href="/docs/ai-chat#read-webpages">{t("How page sharing works →")}</a>
          </div>
          <AiShowcase locale={locale} />
        </section>
        <section id="features" aria-labelledby="features-title" className="examples-section">
          <Examples locale={locale} />
        </section>
        <section aria-labelledby="tools-title" className="highlights-section">
          <h2 className="section-title mb-8" id="tools-title">{t("A few things to try")}</h2>
          <div className="highlights-grid">
            {highlights.map(({ icon: Icon, title, description }) => (
              <div key={title} className="highlight-card">
                <span className="highlight-icon" aria-hidden="true"><Icon size={17} /></span>
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            ))}
          </div>
          <a href={guidePath} className="mt-7 inline-block text-sm font-medium underline underline-offset-4">{t("Explore the file search guide →")}</a>
        </section>
        <section aria-labelledby="plugins-title" className="plugin-section">
          <div>
            <h2 id="plugins-title" className="section-title">{t("Plugins")}</h2>
            <p className="mt-2 max-w-[42ch] text-muted-foreground">{t("Install the tools you want. Plugins can add saved commands, desktop widgets and tools for Beam AI. You choose which plugins can see live searches or work with your model.")}</p>
            <a className="mt-6 inline-block text-sm font-medium underline underline-offset-4" href={localizedPath("/plugins", locale)}>{t("Browse plugins →")}</a>
          </div>
          {plugins.length > 0 && (
            <ul className="divide-y divide-border border-y border-border">
              {plugins.map(plugin => (
                <li key={plugin.id}>
                  <a href={localizedPath(plugin.detailPath, locale)} className="group flex items-center gap-3.5 px-1 py-4">
                    <PluginIcon icon={plugin.icon} src={plugin.iconSrc} small />
                    <div className="min-w-0 flex-1 wrap-anywhere">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold tracking-tight group-hover:underline underline-offset-4">{plugin.name}</h3>
                        {plugin.tools && <BeamAiBadge />}
                      </div>
                      {plugin.description && <p lang="en" className="mt-1 text-sm text-muted-foreground">{plugin.description}</p>}
                    </div>
                    <ChevronRight size={17} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section id="shortcuts" aria-labelledby="shortcuts-title" className="shortcuts-section">
          <ShortcutsSection locale={locale} />
        </section>
        <section id="settings" aria-labelledby="settings-title" className="settings-section">
          <SettingsOverview locale={locale} />
        </section>
        <section id="download" aria-labelledby="download-title" className="download-section">
          <div>
            <h2 id="download-title" className="section-title">{t("Download Beam")}</h2>
            <p className="mt-2 text-muted-foreground">{t("Choose Apple silicon or Intel for macOS, or the x64 installer for Windows.")}</p>
            <p className="mt-3"><VersionBadge locale={locale} prefix={t("Latest release")} /></p>
          </div>
          <Downloads locale={locale} />
        </section>
        <section id="faq" aria-labelledby="faq-title" className="faq-section">
          <FaqSection locale={locale} />
        </section>
      </main>
      <footer className="site-wrap">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border py-6 text-sm text-muted-foreground">
          <p>
            {t("Beam by")} <a className="font-medium text-foreground hover:underline" href="https://www.x21labs.com">x21labs</a>
            {" · "}
            <span className="inline-block">
              {t("Created by")} <a className="font-medium text-foreground hover:underline" href="https://github.com/cyborgoat">@cyborgoat</a>
            </span>
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <a href={guidePath} className="hover:underline">{t("File search guide")}</a>
            <a href={pluginGuidePath} className="hover:underline">{t("Build a plugin")}</a>
            <a href="/docs" className="hover:underline">{t("Documentation")}</a>
            <a href="#faq" className="hover:underline">{t("FAQ")}</a>
            <a href={`${repository}/releases`} className="hover:underline">{t("Releases")}</a>
            <a href={repository} className="hover:underline">{t("Source")}</a>
            <a href={`${repository}/issues`} className="hover:underline">{t("Report an issue")}</a>
            <a href={`${repository}/blob/main/LICENSE`} className="hover:underline">{t("MIT License")}</a>
          </div>
        </div>
      </footer>
    </>
  );
}
