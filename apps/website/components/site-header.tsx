import { type LanguageProps, localizedPath } from "@/lib/i18n";
import Image from "next/image";
import { MainNavigation } from "@/components/main-navigation";

export function SiteHeader({ locale = "en" }: LanguageProps) {
  return (
    <header className="site-header">
      <div className="site-wrap flex h-16 items-center justify-between gap-3">
        <a href={localizedPath("/", locale)} className="flex items-center gap-2 text-[1.125rem] font-semibold tracking-tight">
          <Image src="/beam-icon.png" width={28} height={28} alt="" /> Beam
        </a>
        <MainNavigation locale={locale} />
      </div>
    </header>
  );
}
