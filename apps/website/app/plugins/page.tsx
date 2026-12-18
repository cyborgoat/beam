import Image from "next/image";
import { SiteHeader } from "@/components/site-header";
import { listSitePlugins } from "@/lib/plugins";
import { PluginCards } from "@/components/plugin-cards";
import { pageMetadata, pluginGuidePath } from "@/lib/site";
import formatting from "../../../../src/plugins/previews/format.webp";
import links from "../../../../src/plugins/previews/links.webp";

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
            Give a familiar task a short name. Install a plugin, choose an alias in Settings and type it whenever you need that command.
          </p>
          <a href={pluginGuidePath} className="mt-5 inline-block text-sm font-medium hover:underline">Build a plugin with TypeScript →</a>
        </header>

        <section className="mt-10">
          <h2 className="text-xl font-semibold">Browse plugins</h2>
          <p className="mt-2 text-muted-foreground">
            {plugins.length
              ? "Open a plugin to see its commands, examples and permissions before you install it."
              : "The plugin catalog is unavailable. Restart the development server when online or set BEAM_PLUGINS_DIR to preview local builds."}
          </p>
          <PluginCards plugins={plugins} />
        </section>

        <section className="mt-14 border-t border-border pt-10">
          <h2 className="text-2xl font-semibold tracking-tight">Already in Beam</h2>
          <p className="mt-2 leading-7 text-muted-foreground">Open either built-in plugin in the Settings sidebar to make it your own.</p>
          <div className="mt-6 grid gap-8 md:grid-cols-2">
            <figure>
              <div className="launcher-stage">
                <Image src={formatting} alt="Calculator’s formatting preview rounds 12345 / 7 to 1,763.57" className="h-52 w-full object-contain px-4 sm:px-8" />
              </div>
              <figcaption className="mt-4">
                <h3 className="text-lg font-semibold">Calculator</h3>
                <p className="mt-1 leading-7 text-muted-foreground">Type <code>12345 / 7</code> and press Enter to copy the answer. Choose how many decimal places to keep and whether to copy the expression too.</p>
              </figcaption>
            </figure>
            <figure>
              <div className="launcher-stage">
                <Image src={links} alt="Quicklinks settings with named searches, aliases and switches for saved links" className="h-52 w-full object-contain px-4 sm:px-8" />
              </div>
              <figcaption className="mt-4">
                <h3 className="text-lg font-semibold">Quicklinks</h3>
                <p className="mt-1 leading-7 text-muted-foreground">Try <code>wiki lunar eclipse</code> to search Wikipedia. Add a Quicklink for a site you visit often, give it an alias and check the destination before saving.</p>
              </figcaption>
            </figure>
          </div>
        </section>
        <section className="mt-14 border-t border-border pt-10">
          <h2 className="text-xl font-semibold">Install a plugin from a file</h2>
          <p className="mt-3 max-w-2xl leading-7 text-muted-foreground">In Beam, open Settings → Plugins → Install from File… and choose a trusted <code>.beam-plugin</code> archive. Review the permissions before installing. You can revisit the overview and screenshots offline under Installed.</p>
        </section>
      </main>
    </>
  );
}
