import { translator, type LanguageProps, localizedPath, type Locale } from "@/lib/i18n";
import { ChevronRight } from "lucide-react";
import { PluginDirectory } from "@/components/plugin-directory";
import { PluginIcon } from "@/components/plugin-icon";
import { SiteHeader } from "@/components/site-header";
import { listSitePlugins } from "@/lib/plugins";
import { pageMetadata, pluginGuidePath } from "@/lib/site";

export function metadataFor(locale: Locale) {
  const t = translator(locale);
  return pageMetadata(
    localizedPath("/plugins", locale),
    t("Beam plugins for macOS and Windows"),
    t("Find Beam plugins by name, command, widget or AI tool support. Explore examples and permissions, then install in Beam or download a plugin file."),
  );
}

export function PluginsPage({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const plugins = listSitePlugins().sort((a, b) => a.name.localeCompare(b.name, "en"));

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">{t("Skip to content")}</a>
      <SiteHeader locale={locale} />
      <main id="main" className="site-wrap max-w-3xl py-10 sm:py-16">
        <h1 className="section-title">{t("Plugins")}</h1>
        <p className="mt-3 max-w-[62ch] leading-7 text-muted-foreground">
          {t("Install a plugin to add commands,")}{" "}
          <a href="/docs/plugins#desktop-widgets" className="underline underline-offset-4">{t("desktop widgets")}</a> {t("or")}{" "}
          <a href="/docs/ai-chat#work-with-plugins" className="underline underline-offset-4">{t("AI tools")}</a>
          {t(". Search for “widgets” or “saved commands” to see which plugins support them.")}
        </p>
        <PluginDirectory locale={locale} entries={plugins.map(plugin => ({
          id: plugin.id,
          searchText: [
            plugin.name, plugin.description,
            ...(plugin.tools ? ["AI tools", t("AI tools")] : ["Open in Beam", t("Open in Beam")]),
            ...(plugin.savedCommands ? ["saved commands", t("Saved commands")] : []),
            ...plugin.widgets.flatMap(widget => ["desktop widgets", t("desktop widgets"), widget.title, widget.description]),
            ...plugin.commands.flatMap(command => [command.name, command.alias, ...(command.shortcuts ?? [])]),
          ].join("\n").toLowerCase(),
          row: (
            <a href={localizedPath(plugin.detailPath, locale)}
              className="group -mx-2 flex items-center gap-3 rounded-xl px-2 py-5 transition-colors hover:bg-muted focus-visible:bg-muted sm:-mx-4 sm:gap-4 sm:px-4">
              <PluginIcon icon={plugin.icon} src={plugin.iconSrc} small />
              <div className="min-w-0 flex-1 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h2 className="font-semibold tracking-tight">{plugin.name}</h2>
                  <span className="text-xs text-muted-foreground">v{plugin.version}</span>
                  <span className={plugin.tools ? "rounded-md bg-primary px-2 py-0.5 text-xs text-primary-foreground" : "rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"}>
                    {plugin.tools ? t("AI tools") : t("Open in Beam")}
                  </span>
                  {plugin.widgets.length > 0 && <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">{t("Widgets")}</span>}
                  {plugin.savedCommands && <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">{t("Saved commands")}</span>}
                </div>
                {plugin.description && <p lang="en" className="mt-1 text-sm leading-5 text-muted-foreground">{plugin.description}</p>}
              </div>
              <ChevronRight size={18} className="shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
            </a>
          ),
        }))} />
        <a href={pluginGuidePath} className="mt-7 inline-block text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          {t("Build your own plugin →")}
        </a>
      </main>
    </>
  );
}
