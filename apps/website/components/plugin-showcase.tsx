import * as Tabs from "@radix-ui/react-tabs";
import { ArrowRight, CodeXml } from "lucide-react";
import { PluginIcon } from "@/components/plugin-icon";
import { PluginPreview } from "@/components/plugin-preview";
import { listSitePlugins } from "@/lib/plugins";
import { pluginGuidePath } from "@/lib/site";

export function PluginShowcase() {
  const featured = listSitePlugins().filter(plugin => plugin.previews.length).slice(0, 6);
  return (
    <section aria-labelledby="plugins-title" className="plugin-section py-12 sm:py-16">
      <h2 className="section-title text-balance" id="plugins-title">The things you do on repeat</h2>
      <p className="mt-4 max-w-2xl leading-7 text-muted-foreground">
        Calculator and Quicklinks come with Beam. For the little jobs in between, add a plugin and give its command a name you’ll remember.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm font-medium">
        <a href="/plugins" className="hover:underline">All plugins →</a>
        <a className="inline-flex items-center gap-2 hover:underline" href={pluginGuidePath}>
          <CodeXml size={18} aria-hidden="true" /> Build your first plugin
        </a>
      </div>
      {featured.length > 0 && (
        <Tabs.Root defaultValue={featured[0].id} className="mt-7">
          <Tabs.List aria-label="Plugin demos" className="flex flex-wrap gap-1.5">
            {featured.map(plugin => (
              <Tabs.Trigger key={plugin.id} value={plugin.id}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-transparent px-2.5 text-sm font-medium text-muted-foreground hover:bg-muted data-[state=active]:border-border data-[state=active]:bg-surface data-[state=active]:text-foreground data-[state=active]:shadow-xs">
                <PluginIcon icon={plugin.icon} small /> {plugin.name}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          {featured.map(plugin => {
            const example = plugin.examples[0];
            return (
              <Tabs.Content key={plugin.id} value={plugin.id} className="mt-5 grid items-center gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:gap-10">
                <div className="min-w-0 max-md:order-last">
                  <h3 className="text-2xl font-semibold tracking-tight">{plugin.name}</h3>
                  <p className="mt-2 text-muted-foreground">{plugin.description}</p>
                  {example && <div className="mt-5">
                    <p className="text-sm font-medium">Try in Beam</p>
                    <code className="mt-2 inline-block max-w-full rounded-md border border-border bg-surface px-3 py-2 text-sm wrap-anywhere">{example.input}</code>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{example.description}</p>
                  </div>}
                  <a className="mt-5 inline-flex items-center gap-2 text-sm font-medium hover:underline" href={plugin.detailPath}>
                    Explore {plugin.name} <ArrowRight size={15} aria-hidden="true" />
                  </a>
                </div>
                <PluginPreview previews={plugin.previews} />
              </Tabs.Content>
            );
          })}
        </Tabs.Root>
      )}
    </section>
  );
}
