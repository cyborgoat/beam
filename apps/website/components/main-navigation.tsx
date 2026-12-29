"use client";

import { hasTranslation, translator, type LanguageProps, localizedPath } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Check, Github, Globe, Menu, X } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { usePathname } from "next/navigation";
import { installGuidePath, repository } from "@/lib/site";

const languages = [
  { code: "en", label: "English" },
  { code: "zh-CN", label: "简体中文" },
] as const;

export function MainNavigation({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const path = usePathname();
  const [open, setOpen] = useState<"navigation" | "language" | null>(null);
  const navigationOpen = open === "navigation";
  const languageOpen = open === "language";
  const menu = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const languageToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const compact = window.matchMedia("(width < 880px), (hover: none) and (pointer: coarse)");
    const close = () => setOpen(null);
    function outside(event: PointerEvent) {
      if (!menu.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("pointerdown", outside);
    compact.addEventListener("change", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      compact.removeEventListener("change", close);
    };
  }, [open]);

  return (
    <nav ref={menu} aria-label={t("Main navigation")} className="relative flex items-center gap-2 text-sm font-medium"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null);
      }}
      onKeyDown={event => {
        if (open && event.key === "Escape") {
          setOpen(null);
          (languageOpen ? languageToggle : toggle).current?.focus();
        }
      }}>
      <button ref={toggle} type="button" aria-label={navigationOpen ? t("Close navigation") : t("Open navigation")}
        aria-expanded={navigationOpen} aria-controls="main-links" onClick={() => setOpen(navigationOpen ? null : "navigation")}
        className="nav-toggle size-11 cursor-pointer place-items-center rounded-md hover:bg-muted focus-visible:outline-2">
        {navigationOpen ? <X size={21} aria-hidden="true" /> : <Menu size={21} aria-hidden="true" />}
      </button>
      <div id="main-links" className="nav-links" data-open={navigationOpen} onClick={() => setOpen(null)}>
        <a href={localizedPath("/#features", locale)} className="nav-link">{t("Features")}</a>
        <a href={localizedPath("/#ai", locale)} className="nav-link">Beam AI</a>
        <a href={localizedPath("/plugins", locale)} className="nav-link">{t("Plugins")}</a>
        <a href={installGuidePath} className="nav-link">{t("Install")}</a>
        <a href="/docs" className="nav-link">{t("Docs")}</a>
        <a href={repository} className="nav-link nav-github" aria-label={t("Beam repository on GitHub")}>
          <Github size={19} aria-hidden="true" />
          <span className="nav-github-label">GitHub</span>
        </a>
        <DownloadButton locale={locale} navbar />
      </div>
      {hasTranslation(path) && (
        <div className="nav-language relative" onBlur={event => {
          if (languageOpen && !event.currentTarget.contains(event.relatedTarget)) setOpen(null);
        }}>
          <button ref={languageToggle} type="button" aria-label={t("Choose language")}
            aria-expanded={languageOpen} aria-controls="language-links"
            onClick={() => setOpen(languageOpen ? null : "language")}
            className="nav-link size-11 cursor-pointer justify-center aria-expanded:bg-muted">
            <Globe size={19} aria-hidden="true" />
          </button>
          <div id="language-links" className="language-links" hidden={!languageOpen}>
            {languages.map(({ code, label }) => (
              <a key={code} className="nav-link w-full justify-between" href={localizedPath(path, code)}
                lang={code} hrefLang={code} aria-current={code === locale ? "page" : undefined}
                onClick={event => {
                  event.currentTarget.search = location.search;
                  event.currentTarget.hash = location.hash;
                  setOpen(null);
                }}>
                {label}
                {code === locale && <Check size={16} aria-hidden="true" />}
              </a>
            ))}
          </div>
        </div>
      )}
    </nav>
  );
}
