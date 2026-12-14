import type { SitePlugin } from "@/lib/plugins";
import { PluginIcon } from "@/components/plugin-icon";

export function PluginCards({ plugins }: { plugins: SitePlugin[] }) {
  return (
    <ul className="mt-4 grid gap-4 sm:grid-cols-2 ">
      {plugins.map((plugin) => (
        <li key={plugin.id}>
          <a
            href={plugin.detailPath}
            className="block h-full rounded-xl border border-border bg-surface p-5 transition hover:border-foreground/20"
          >
            <div className="flex items-start gap-3">
              <PluginIcon icon={plugin.icon} />
              <div className="min-w-0">
                <h3 className="text-lg font-semibold tracking-tight">{plugin.name}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{plugin.description}</p>
                <p className="mt-3 text-xs text-muted-foreground">
                  {plugin.builtin ? "Included" : "v" + plugin.version} · View plugin →
                </p>
              </div>
            </div>
          </a>
        </li>
      ))}
    </ul>
  );
}
