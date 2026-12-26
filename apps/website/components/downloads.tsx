"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { ArrowDownToLine, ArrowUpRight } from "lucide-react";
import { installGuidePath } from "@/lib/site";
import { PlatformIcon, type Platform } from "@/components/platform-icon";
import { getInstallerUrl, RELEASES_URL, useLatestRelease } from "@/lib/release";

const platforms: { title: Platform; detail: string; suffix: string }[] = [
  { title: "macOS", detail: "Apple silicon", suffix: "macos-arm64.dmg" },
  { title: "macOS", detail: "Intel", suffix: "macos-x64.dmg" },
  { title: "Windows", detail: "x64", suffix: "windows-x64.exe" },
];

export function Downloads({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const { release, version } = useLatestRelease();

  return (
    <div>
      <ul className="divide-y divide-border border-y border-border">
        {platforms.map(({ title, detail: variant, suffix }) => {
          const detail = variant === "Apple silicon" ? t("Apple silicon") : variant;
          const { href, hasInstaller } = getInstallerUrl(release, suffix);
          return (
            <li key={suffix}>
              <a href={href} aria-label={t(hasInstaller ? "Download Beam for {0} {1}" : "View Beam releases for {0} {1}", title, detail)} className="flex min-h-17 items-center gap-3.5 px-2.5 py-3 hover:bg-muted focus-visible:-outline-offset-2 sm:px-4">
                <span className="grid size-7 shrink-0 place-items-center"><PlatformIcon platform={title} /></span>
                <span className="flex flex-1 flex-wrap items-baseline gap-x-3"><span className="font-medium">{title}</span><span className="text-sm text-muted-foreground">{detail}</span></span>
                <span className="text-xs font-medium text-muted-foreground">{suffix.endsWith(".dmg") ? "DMG" : "EXE"}</span>
                {hasInstaller ? <ArrowDownToLine aria-hidden="true" size={18} /> : <ArrowUpRight aria-hidden="true" size={18} />}
              </a>
            </li>
          );
        })}
      </ul>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <a href={RELEASES_URL} className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">{t("All releases on GitHub")} <ArrowUpRight aria-hidden="true" size={14} /></a>
        <span className="font-mono text-xs text-muted-foreground">{t("Latest:")} {version}</span>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">
        {t("Seeing a security warning?")} <a href={installGuidePath} className="font-medium text-foreground underline underline-offset-4">{t("Read the installation guide")}</a>{t(".")}
      </p>
    </div>
  );
}
