import { PluginGallery } from "../../../packages/plugin-gallery";
import type { SitePlugin } from "@/lib/plugins";

export function PluginPreview({ previews }: Pick<SitePlugin, "previews">) {
  return <PluginGallery previews={previews} classes={{
    gallery: "mt-8",
    frame: "launcher-stage px-3 py-5 sm:px-12 sm:py-10",
    image: "w-full max-w-[696px] drop-shadow-2xl",
    options: "mt-3 flex flex-wrap justify-center gap-1",
    button: "cursor-pointer rounded-md px-3 py-2 text-sm text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-primary",
  }} />;
}
