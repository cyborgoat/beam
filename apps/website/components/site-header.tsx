import { translator, type LanguageProps, localizedPath } from "@/lib/i18n";
import Image from "next/image";
import { TriangleAlert } from "lucide-react";
import { MainNavigation } from "@/components/main-navigation";
import { installGuidePath } from "@/lib/site";

export function SiteHeader({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  return (
    <>
      <aside aria-label={t("Development notice")} className="border-b border-amber-200 bg-amber-50 text-amber-950">
        <div className="site-wrap flex items-baseline justify-center gap-2 py-2.5 text-sm">
          <TriangleAlert size={15} aria-hidden="true" className="shrink-0 self-start mt-0.5" />
          <p>
            <strong className="font-semibold">{t("Beam is under development.")}</strong>{" "}
            {t("The Mac app isn’t notarized and the Windows installer is unsigned.")}{" "}
            <a href={installGuidePath} className="whitespace-nowrap font-medium underline underline-offset-3">{t("Installation guide")}</a>
          </p>
        </div>
      </aside>
      <header className="site-header">
        <div className="site-wrap flex h-16 items-center justify-between gap-3">
          <a href={localizedPath("/", locale)} className="flex items-center gap-2 text-[1.125rem] font-semibold tracking-tight">
            <Image src="/beam-icon.png" width={28} height={28} alt="" /> Beam
          </a>
          <MainNavigation locale={locale} />
        </div>
      </header>
    </>
  );
}
