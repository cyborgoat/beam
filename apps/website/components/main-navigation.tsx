"use client";

import { useEffect, useRef, useState } from "react";
import { Github, Menu, X } from "lucide-react";
import { DownloadButton } from "@/components/download-button";
import { repository } from "@/lib/site";

export function MainNavigation() {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const compact = window.matchMedia("(width < 760px), (hover: none) and (pointer: coarse)");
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
    <nav ref={menu} aria-label="Main navigation" className="relative text-sm font-medium"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (open && event.key === "Escape") {
          setOpen(false);
          toggle.current?.focus();
        }
      }}>
      <button ref={toggle} type="button" aria-label={open ? "Close navigation" : "Open navigation"}
        aria-expanded={open} aria-controls="main-links" onClick={() => setOpen(value => !value)}
        className="nav-toggle size-11 cursor-pointer place-items-center rounded-md hover:bg-muted focus-visible:outline-2">
        {open ? <X size={21} aria-hidden="true" /> : <Menu size={21} aria-hidden="true" />}
      </button>
      <div id="main-links" className="nav-links" data-open={open} onClick={() => setOpen(false)}>
        <a href="/#features" className="nav-link">Features</a>
        <a href="/#ai" className="nav-link">Beam AI</a>
        <a href="/plugins" className="nav-link">Plugins</a>
        <a href="/docs" className="nav-link">Docs</a>
        <a href="/#shortcuts" className="nav-link">Shortcuts</a>
        <a href="/#faq" className="nav-link">FAQ</a>
        <a href={repository} className="nav-link nav-github" aria-label="Beam repository on GitHub">
          <Github size={19} aria-hidden="true" />
          <span className="nav-github-label">GitHub</span>
        </a>
        <DownloadButton navbar />
      </div>
    </nav>
  );
}
