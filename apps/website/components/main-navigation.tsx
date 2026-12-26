"use client";

import { hasTranslation, translator, type LanguageProps, localizedPath } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Github, Languages, Menu, X } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { usePathname } from "next/navigation";
import { repository } from "@/lib/site";

export function MainNavigation({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const path = usePathname();
  const other = locale === "en" ? "zh-CN" : "en";
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const compact = window.matchMedia("(width < 880px), (hover: none) and (pointer: coarse)");
    const close = () => setOpen(false);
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
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (open && event.key === "Escape") {
          setOpen(false);
          toggle.current?.focus();
        }
      }}>
      <button ref={toggle} type="button" aria-label={open ? t("Close navigation") : t("Open navigation")}
        aria-expanded={open} aria-controls="main-links" onClick={() => setOpen(value => !value)}
        className="nav-toggle size-11 cursor-pointer place-items-center rounded-md hover:bg-muted focus-visible:outline-2">
        {open ? <X size={21} aria-hidden="true" /> : <Menu size={21} aria-hidden="true" />}
      </button>
      <div id="main-links" className="nav-links" data-open={open} onClick={() => setOpen(false)}>
        <a href={localizedPath("/#features", locale)} className="nav-link">{t("Features")}</a>
        <a href={localizedPath("/#ai", locale)} className="nav-link">Beam AI</a>
        <a href={localizedPath("/plugins", locale)} className="nav-link">{t("Plugins")}</a>
        <a href="/docs" className="nav-link">{t("Docs")}</a>
        <a href={localizedPath("/#shortcuts", locale)} className="nav-link">{t("Shortcuts")}</a>
        <a href={localizedPath("/#faq", locale)} className="nav-link">{t("FAQ")}</a>
        <a href={repository} className="nav-link nav-github" aria-label={t("Beam repository on GitHub")}>
          <Github size={19} aria-hidden="true" />
          <span className="nav-github-label">GitHub</span>
        </a>
        <DownloadButton locale={locale} navbar />
      </div>
      {hasTranslation(path) && (
        <a className="nav-link nav-language gap-1.5 whitespace-nowrap" href={localizedPath(path, other)}
          lang={other} hrefLang={other} onClick={event => {
            event.currentTarget.search = location.search;
            event.currentTarget.hash = location.hash;
          }}>
          <Languages size={17} aria-hidden="true" />
          {other === "en" ? "English" : "简体中文"}
        </a>
      )}
    </nav>
  );
}
