import { notFound } from "next/navigation";
import { pageMetadata, pluginGuidePath, site } from "@/lib/site";
import { Download } from "lucide-react";
import { LocalInstall } from "@/components/local-install";
import { SiteHeader } from "@/components/site-header";
import { getSitePlugin, listSitePlugins } from "@/lib/plugins";
import { PluginIcon } from "@/components/plugin-icon";
import { PluginPreview } from "@/components/plugin-preview";

const access: Record<string,string> = {
  network: "Connect to domains you allow in Settings",
  "calendar:read": "Read attached iCalendar files",
  storage: "Save data locally", clipboard: "Copy text to the clipboard",
  "notes:folder": "Read and edit Markdown in a folder you choose", "files:pick": "Pick files", "files:open": "Open files and show thumbnails", open_url: "Open links",
};

export function generateStaticParams() {
  return listSitePlugins().map((plugin) => ({ id: plugin.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const plugin = getSitePlugin(id);
  if (!plugin) return {};
  return pageMetadata(
    plugin.detailPath,
    `${plugin.name} | Beam plugin for macOS and Windows`,
    plugin.description || plugin.about || `Explore ${plugin.name} commands, permissions and installation in Beam.`,
  );
}

export default async function PluginDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const plugin = getSitePlugin(id);
  if (!plugin) notFound();
  const download = new URL(plugin.downloadUrl, site);

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">Skip to content</a>
      <SiteHeader />
      <main id="main" className="site-wrap py-12 sm:py-16">
        <p className="text-sm">
          <a href="/plugins" className="font-medium text-muted-foreground underline-offset-4 hover:underline">← All plugins</a>
        </p>

        <header className="mt-6 mb-8 flex flex-wrap items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <PluginIcon icon={plugin.icon} src={plugin.iconSrc} />
            <div>
              <h1 className="text-4xl font-semibold tracking-tight">{plugin.name}</h1>
              <p className="mt-1 text-muted-foreground">{plugin.description}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-start gap-3 text-sm font-medium">
            {process.env.NODE_ENV === "development" ? <LocalInstall id={plugin.id} /> :
              <a href={plugin.installUrl} className="inline-flex h-11 items-center rounded-lg bg-primary px-5 text-primary-foreground transition-colors hover:bg-primary/90">Install in Beam</a>}
            <a download href={download.pathname + download.search}
              aria-label={`Download ${plugin.name} plugin`} title={`Download ${plugin.id}.beam-plugin`}
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-border bg-background px-4 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2">
              <Download size={16} aria-hidden="true" /> Download
            </a>
          </div>
        </header>
        <PluginPreview previews={plugin.previews} />
        <div className="mt-10 grid gap-10 md:grid-cols-[2fr_1fr] md:gap-16">
          <article className="space-y-9">
            {plugin.about && <section>
              <h2 className="text-2xl font-semibold tracking-tight">About {plugin.name}</h2>
              <p className="mt-3 leading-7 text-muted-foreground">{plugin.about}</p>
            </section>}
            {plugin.examples.length > 0 && <section>
              <h2 className="text-xl font-semibold">How to use</h2>
              {plugin.examples.map(example => <div key={example.input} className="mt-5">
                <kbd className="rounded-md border border-border bg-surface px-2 py-1 text-sm">{example.input}</kbd>
                <p className="mt-2 text-muted-foreground">{example.description}</p>
              </div>)}
            </section>}
            {plugin.commands.length > 0 && <section>
              <h2 className="text-xl font-semibold">Commands</h2>
              {plugin.commands.map(command => <div className="flex items-center justify-between gap-3 border-b border-border py-4" key={command.name}>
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
            <h2 className="text-lg font-semibold">Plugin information</h2>
            <p>Version {plugin.version}</p>
            <p>Requires <a href="/" className="underline">Beam for macOS or Windows</a></p>
            <h3 className="border-t border-border pt-5 font-medium">Permissions</h3>
            {plugin.permissions.length ? <ul className="space-y-2 text-muted-foreground">
              {plugin.permissions.map(permission => <li key={permission}>{access[permission] ?? permission}</li>)}
            </ul> : <p>None required</p>}
            <div className="border-t border-border pt-5 leading-6 text-muted-foreground">
              <p>Using the download? In Beam, open Settings → Plugins → Install from File… and select the <code>.beam-plugin</code> file.</p>
              <a className="mt-4 inline-block font-medium text-foreground hover:underline" href={pluginGuidePath}>Build your own plugin →</a>
            </div>
          </aside>
        </div>
      </main>
    </>
  );
}
