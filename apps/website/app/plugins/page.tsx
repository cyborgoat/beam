import { SiteHeader } from "@/components/site-header";
import { listSitePlugins } from "@/lib/plugins";
import { PluginCards } from "@/components/plugin-cards";
import { pageMetadata, repository } from "@/lib/site";

export const metadata = pageMetadata(
  "/plugins",
  "Beam plugins for macOS and Windows | Commands and permissions",
  "Browse plugins for the Beam desktop launcher. Check commands, examples and permissions, then install from the directory or a local .beam-plugin file.",
);

export default function PluginsPage() {
  const plugins = listSitePlugins();

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-20 focus:bg-background focus:p-3">Skip to content</a>
      <SiteHeader />
      <main id="main" className="site-wrap py-12 sm:py-16">
        <header className="max-w-2xl">
          <p className="hero-kicker">Beam plugins for macOS and Windows</p>
          <h1 className="section-title">What do you reach for every day?</h1>
          <p className="mt-5 max-w-[52ch] text-lg leading-relaxed text-muted-foreground">
            Give a familiar task a short name. Each plugin adds commands to Beam that you can call up by typing an alias.
          </p>
        </header>

        <section className="mt-10">
          <h2 className="text-xl font-semibold">Browse plugins</h2>
          <p className="mt-2 text-muted-foreground">
            {plugins.length
              ? "Open a plugin to see its commands, examples and permissions before you install it."
              : "The plugin catalog is unavailable. Restart the development server when online or set BEAM_PLUGINS_DIR to preview local builds."}
          </p>
          <PluginCards plugins={plugins} />
          <h2 className="mt-10 text-xl font-semibold">Install a plugin from a file</h2>
          <p className="mt-3 max-w-2xl leading-7 text-muted-foreground">In Beam, open Settings → Plugins → Install from File… and choose a <code>.beam-plugin</code> archive. Calculator and Quicklinks are built in and already available in Settings.</p>
          <a className="mt-4 inline-block underline underline-offset-4" href={`${repository}/blob/main/docs/plugin-developer-guide.md`}>Build a plugin with the TypeScript SDK</a>
        </section>
      </main>
    </>
  );
}
