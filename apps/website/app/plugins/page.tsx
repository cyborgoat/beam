import { SiteHeader } from "@/components/site-header";
import { listSitePlugins } from "@/lib/plugins";
import { PluginCards } from "@/components/plugin-cards";

export const metadata = {
  title: "Plugins — Beam",
  description: "Browse official Beam plugins and install them in the desktop app.",
  alternates: { canonical: "/plugins" },
};

export default function PluginsPage() {
  const plugins = listSitePlugins();

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">Skip to content</a>
      <SiteHeader />
      <main id="main" className="site-wrap py-12 sm:py-16">
        <header className="max-w-2xl">
          <p className="text-sm font-medium text-muted-foreground">Plugins</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Extend Beam with plugins</h1>
          <p className="mt-3 text-muted-foreground">
            Explore commands, see how they work, and install plugins in Beam.
          </p>
        </header>

        {[true, false].map(builtin => <section key={String(builtin)} className="mt-10">
          <h2 className="text-xl font-semibold">{builtin ? "Included with Beam" : "Available to install"}</h2>
          <PluginCards plugins={plugins.filter(plugin => plugin.builtin === builtin)} />
        </section>)}

      </main>
    </>
  );
}
