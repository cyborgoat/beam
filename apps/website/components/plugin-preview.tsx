import { translator, type LanguageProps } from "@/lib/i18n";
import { PluginGallery } from "../../../packages/plugin-gallery";
import type { SitePlugin } from "@/lib/plugins";

export function PluginPreview({ locale = "en", previews }: LanguageProps & Pick<SitePlugin, "previews">) {
  const t = translator(locale);
  return <PluginGallery label={t("Plugin screenshots")} previews={previews} classes={{
    gallery: "min-w-0 @container",
    frame: "launcher-stage",
    image: "h-[clamp(15rem,77cqw,36rem)] w-full max-w-[760px] object-contain px-2 py-4 drop-shadow-2xl @xl:p-8",
    options: "mt-3 flex flex-wrap justify-center gap-1",
    button: "cursor-pointer rounded-md px-3 py-2 text-sm text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-primary",
  }} />;
}
