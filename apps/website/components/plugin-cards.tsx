import Image from "next/image";
import { ArrowRight, CodeXml } from "lucide-react";
import type { SitePlugin } from "@/lib/plugins";
import { pluginGuidePath } from "@/lib/site";
import { PluginIcon } from "@/components/plugin-icon";

export function PluginCards({ plugins }: { plugins: SitePlugin[] }) {
  return (
    <ul className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {plugins.map(plugin => {
        const preview = plugin.previews[0];
        return (
          <li key={plugin.id}>
            <a href={plugin.detailPath}
              className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface transition-shadow hover:shadow-md">
              <div className="launcher-stage aspect-[1.55] !rounded-none">
                {preview
                  ? <Image src={preview.url} alt={preview.alt} fill className="object-contain p-4 drop-shadow-xl" />
                  : <PluginIcon icon={plugin.icon} />}
              </div>
              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-center gap-2.5">
                  <PluginIcon icon={plugin.icon} small />
                  <h3 className="text-lg font-semibold tracking-tight">{plugin.name}</h3>
                  <ArrowRight size={17} className="ml-auto text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
                </div>
                <p className="mt-2 mb-5 text-sm leading-6 text-muted-foreground">{plugin.description}</p>
                <p className="mt-auto text-xs text-muted-foreground">
                  v{plugin.version} · {plugin.commands.length} {plugin.commands.length === 1 ? "command" : "commands"}
                  {plugin.permissions.length === 0 && " · No permissions"}
                </p>
              </div>
            </a>
          </li>
        );
      })}
      <li>
        <a href={pluginGuidePath} className="flex h-full flex-col justify-center rounded-2xl border border-dashed border-foreground/25 p-7 hover:bg-surface">
          <CodeXml size={28} aria-hidden="true" />
          <h3 className="mt-6 text-xl font-semibold tracking-tight">Build your own plugin</h3>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Start with a TypeScript command, build a bundle and run it in the Beam app you already have.</p>
          <span className="mt-6 text-sm font-medium">Follow the walkthrough →</span>
        </a>
      </li>
    </ul>
  );
}
