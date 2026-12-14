import { LocalInstall } from "@/components/local-install";
import { SiteHeader } from "@/components/site-header";
import { getSitePlugin, listSitePlugins } from "@/lib/plugins";
import { PluginIcon } from "@/components/plugin-icon";
import { PluginPreview } from "@/components/plugin-preview";

const access: Record<string,string> = {
  storage: "Save data locally", clipboard: "Copy text to the clipboard",
  "files:pick": "Pick files", "files:open": "Open files", open_url: "Open links",
};
import { notFound } from "next/navigation";

export function generateStaticParams() {
  return listSitePlugins().map((plugin) => ({ id: plugin.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const plugin = getSitePlugin(id);
  if (!plugin) return {};
  return {
    title: `${plugin.name} — Beam Plugins`,
    description: plugin.description,
    alternates: { canonical: plugin.detailPath },
  };
}

export default async function PluginDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const plugin = getSitePlugin(id);
  if (!plugin) notFound();

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">Skip to content</a>
      <SiteHeader />
      <main id="main" className="site-wrap py-12 sm:py-16">
        <p className="text-sm">
          <a href="/plugins" className="font-medium text-muted-foreground underline-offset-4 hover:underline">← All plugins</a>
        </p>

        <header className="mt-6 flex flex-wrap items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <PluginIcon icon={plugin.icon} />
            <div>
              <h1 className="text-4xl font-semibold tracking-tight">{plugin.name}</h1>
              <p className="mt-1 text-muted-foreground">{plugin.description}</p>
            </div>
          </div>
          {plugin.builtin ? <div className="flex flex-wrap items-center gap-4 text-sm">
            <span className="font-medium">Included with Beam</span>
            <a href="/#download" className="rounded-lg bg-primary px-5 py-3 font-medium text-primary-foreground">Download Beam</a>
          </div> : <div className="flex flex-wrap items-center gap-4 text-sm font-medium">
            {process.env.NODE_ENV === "development" ? <LocalInstall id={plugin.id} /> :
              <a href={plugin.installUrl} className="rounded-lg bg-primary px-5 py-3 text-primary-foreground">Install in Beam</a>}
            <a download href={new URL(plugin.downloadUrl).pathname} className="underline-offset-4 hover:underline">Download .beam-plugin</a>
          </div>}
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
                {command.alias && <kbd className="rounded border border-border px-2 text-sm">{command.alias}</kbd>}
              </div>)}
            </section>}
          </article>
          <aside className="space-y-5 text-sm">
            {plugin.builtin ? <>
              <h2 className="text-lg font-semibold">Configure {plugin.name}</h2>
              <p>Open Settings in Beam, select {plugin.name} under Installed, then choose Settings.</p>
              <p>{plugin.id === "calculator" ? "Choose a prefix, change the alias and preview how numbers will look before copying." :
                "Select Overview to add a template. Edit the alias and destination, then save your Quicklink."}</p>
            </> : <>
            <h2 className="text-lg font-semibold">Plugin information</h2>
            <p>Version {plugin.version}</p>
            <p>Requires <a href="/" className="underline">Beam for macOS or Windows</a></p>
            <h3 className="border-t border-border pt-5 font-medium">Permissions</h3>
            {plugin.permissions.length ? <ul className="space-y-2 text-muted-foreground">
              {plugin.permissions.map(permission => <li key={permission}>{access[permission] ?? permission}</li>)}
            </ul> : <p>None required</p>}
            </>}
          </aside>
        </div>
      </main>
    </>
  );
}
