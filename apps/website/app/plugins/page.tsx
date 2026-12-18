import { ChevronRight } from "lucide-react";
import { PluginDirectory } from "@/components/plugin-directory";
import { PluginIcon } from "@/components/plugin-icon";
import { SiteHeader } from "@/components/site-header";
import { listSitePlugins } from "@/lib/plugins";
import { pageMetadata, pluginGuidePath } from "@/lib/site";

export const metadata = pageMetadata(
  "/plugins",
  "Beam plugins for macOS and Windows",
  "Search Beam plugins by name or command. Explore examples and permissions, then install in Beam or download a plugin file.",
);

export default function PluginsPage() {
  const plugins = listSitePlugins().sort((a, b) => a.name.localeCompare(b.name, "en"));

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">Skip to content</a>
      <SiteHeader />
      <main id="main" className="site-wrap max-w-3xl py-10 sm:py-16">
        <h1 className="section-title">Plugins</h1>
        <PluginDirectory entries={plugins.map(plugin => ({
          id: plugin.id,
          searchText: [plugin.name, plugin.description, ...plugin.commands.map(command => command.name)].join("\n").toLowerCase(),
          row: (
            <a href={plugin.detailPath}
              className="group -mx-2 flex items-center gap-3 rounded-xl px-2 py-5 transition-colors hover:bg-muted focus-visible:bg-muted sm:-mx-4 sm:gap-4 sm:px-4">
              <PluginIcon icon={plugin.icon} src={plugin.iconSrc} small />
              <div className="min-w-0 flex-1 wrap-anywhere">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <h2 className="font-semibold tracking-tight">{plugin.name}</h2>
                  <span className="text-xs text-muted-foreground">v{plugin.version}</span>
                </div>
                {plugin.description && <p className="mt-1 text-sm leading-5 text-muted-foreground">{plugin.description}</p>}
              </div>
              <ChevronRight size={18} className="shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
            </a>
          ),
        }))} />
        <a href={pluginGuidePath} className="mt-7 inline-block text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          Build your own plugin →
        </a>
      </main>
    </>
  );
}
