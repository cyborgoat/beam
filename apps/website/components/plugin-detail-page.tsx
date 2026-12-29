import { translator, type LanguageProps, localizedPath, type Locale } from "@/lib/i18n";
import { notFound } from "next/navigation";
import { pageMetadata, pluginGuidePath, site } from "@/lib/site";
import { Download } from "lucide-react";
import { LocalInstall } from "@/components/local-install";
import { SiteHeader } from "@/components/site-header";
import { getSitePlugin } from "@/lib/plugins";
import { BeamAiBadge, PluginIcon } from "@/components/plugin-icon";
import { PluginPreview } from "@/components/plugin-preview";

export function detailMetadata(id: string, locale: Locale) {
  const t = translator(locale);
  const plugin = getSitePlugin(id);
  if (!plugin) return {};
  return pageMetadata(
    localizedPath(plugin.detailPath, locale),
    t("{0} | Beam plugin for macOS and Windows", plugin.name),
    plugin.description || plugin.about || t("Explore {0} commands, permissions and installation in Beam.", plugin.name),
  );
}

export function PluginDetailPage({ id, locale = "en" }: LanguageProps & { id: string }) {
  const t = translator(locale);
  const plugin = getSitePlugin(id);
  if (!plugin) notFound();
  const access: Record<string, string> = {
    network: t("Connect to domains you allow in Settings"),
    "screen:capture": t("Capture the screen when you start a capture command"),
    "calendar:read": t("Read attached iCalendar files"),
    reminders: t("Show scheduled desktop reminders"),
    "search:live": t("Read text typed in launcher search when allowed"),
    storage: t("Save data locally"),
    clipboard: t("Copy text to the clipboard"),
    "workspace:read": t("Read approved files in a folder you choose"),
    "workspace:write": t("Write, move and trash approved files"),
    "files:pick": t("Pick files"),
    "files:open": t("Open files and show thumbnails"),
    open_url: t("Open links"),
  };
  const download = new URL(plugin.downloadUrl, site);

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">{t("Skip to content")}</a>
      <SiteHeader locale={locale} />
      <main id="main" className="site-wrap py-12 sm:py-16">
        <p className="text-sm">
          <a href={localizedPath("/plugins", locale)} className="font-medium text-muted-foreground underline-offset-4 hover:underline">{t("← All plugins")}</a>
        </p>

        <header className="mt-6 mb-8 flex flex-wrap items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <PluginIcon icon={plugin.icon} src={plugin.iconSrc} />
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-4xl font-semibold tracking-tight">{plugin.name}</h1>
                {plugin.tools && <BeamAiBadge />}
              </div>
              <p lang="en" className="mt-1 text-muted-foreground">{plugin.description}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-start gap-3 text-sm font-medium">
            {process.env.NODE_ENV === "development" ? <LocalInstall locale={locale} id={plugin.id} /> :
              <a href={plugin.installUrl} className="inline-flex h-11 items-center rounded-lg bg-primary px-5 text-primary-foreground transition-colors hover:bg-primary/90">{t("Install in Beam")}</a>}
            <a download href={download.pathname + download.search}
              aria-label={t("Download {0} plugin", plugin.name)} title={t("Download {0}", download.pathname.split("/").at(-1) ?? plugin.name)}
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-border bg-background px-4 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2">
              <Download size={16} aria-hidden="true" /> {t("Download")}
            </a>
          </div>
        </header>
        <PluginPreview locale={locale} previews={plugin.previews} />
        <div className="mt-10 grid gap-10 md:grid-cols-[2fr_1fr] md:gap-16">
          <article className="space-y-9">
            {plugin.about && <section>
              <h2 className="text-2xl font-semibold tracking-tight">{t("About")} {plugin.name}</h2>
              <p lang="en" className="mt-3 leading-7 text-muted-foreground">{plugin.about}</p>
            </section>}
            {plugin.examples.length > 0 && <section>
              <h2 className="text-xl font-semibold">{t("How to use")}</h2>
              {plugin.examples.map(example => <div lang="en" key={example.input} className="mt-5">
                <kbd className="rounded-md border border-border bg-surface px-2 py-1 text-sm">{example.input}</kbd>
                <p className="mt-2 text-muted-foreground">{example.description}</p>
              </div>)}
            </section>}
            {plugin.widgets.length > 0 && <section>
              <h2 className="text-xl font-semibold">{t("Desktop widgets")}</h2>
              {plugin.widgets.map(widget => <div lang="en" key={widget.title} className="mt-4">
                <h3 className="font-medium">{widget.title}</h3>
                <p className="mt-1 text-muted-foreground">{widget.description}</p>
              </div>)}
              <a className="mt-3 inline-block text-sm underline underline-offset-4" href="/docs/plugins#desktop-widgets">{t("Set up widgets →")}</a>
            </section>}
            {plugin.savedCommands && <section>
              <h2 className="text-xl font-semibold">{t("Saved commands")}</h2>
              <p className="mt-3 text-muted-foreground">{t("Search for saved items by name or alias and pin them to Favorites. These commands work with live search access turned off.")}</p>
            </section>}
            {plugin.commands.length > 0 && <section>
              <h2 className="text-xl font-semibold">{t("Commands")}</h2>
              {plugin.commands.map(command => <div lang="en" className="flex items-center justify-between gap-3 border-b border-border py-4" key={command.name}>
                <div><h3 className="font-medium">{command.name}</h3>
                  <p className="text-sm text-muted-foreground">{command.subtitle}</p></div>
                <div className="flex flex-wrap justify-end gap-1">
                  {[command.alias, ...(command.shortcuts ?? [])].filter(Boolean).map(shortcut =>
                    <kbd key={shortcut} className="rounded border border-border px-2 text-sm break-all">{shortcut}</kbd>)}
                </div>
              </div>)}
            </section>}
          </article>
          <aside className="space-y-5 text-sm">
            <h2 className="text-lg font-semibold">{t("Plugin information")}</h2>
            <p>{t("Version")} {plugin.version}</p>
            <p>{t("Requires")} <a href={localizedPath("/", locale)} className="underline">{t("Beam for macOS or Windows")}</a></p>
            <div className="border-t border-border pt-5">
              <h3 className="font-medium"><a className="underline underline-offset-4" href="/docs/ai-chat">{plugin.tools ? "Beam AI" : t("Open in Beam")}</a></h3>
              <p className="mt-2 leading-6 text-muted-foreground">{plugin.tools
                ? t("Beam AI can look up items and propose edits by default. You review changes before they apply. Manage access in Settings → Beam AI → Tools.")
                : t("Chat can suggest a command. Select Open to finish the task yourself in Beam.")}</p>
            </div>
            <h3 className="border-t border-border pt-5 font-medium">{t("Permissions")}</h3>
            {plugin.permissions.length ? <ul className="space-y-2 text-muted-foreground">
              {plugin.permissions.map(permission => <li key={permission}>{access[permission] ?? permission}</li>)}
            </ul> : <p>{t("None required")}</p>}
            <div className="border-t border-border pt-5 leading-6 text-muted-foreground">
              <p>{t("To install a download, open Settings → Plugins → Install from File… and select the")} <code>.beam-plugin</code> {t("file. This also works over a higher development version.")}</p>
              <a className="mt-4 inline-block font-medium text-foreground hover:underline" href={pluginGuidePath}>{t("Build your own plugin →")}</a>
            </div>
          </aside>
        </div>
      </main>
    </>
  );
}
