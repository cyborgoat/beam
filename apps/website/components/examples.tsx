"use client";

import * as Tabs from "@radix-ui/react-tabs";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

const examples = [
  {
    id: "apps",
    label: "Apps",
    title: "Launch Calendar",
    description: "Type an app name in the unified search bar and press Enter.",
    image: "/examples/calendar.webp",
    compactImage: "/examples/calendar-compact.webp",
    alt: "Beam launcher filtered to Apps, with Calendar selected under Applications",
  },
  {
    id: "files",
    label: "Files",
    title: "Find files by category",
    description: "Results are grouped into Documents, Text & Code, Folders, and more—with preset and custom file-type filters.",
    image: "/examples/brief.webp",
    compactImage: "/examples/brief-compact.webp",
    alt: "Beam launcher filtered to Files, with Project Brief.pdf selected under Documents and Briefs under Folders",
  },
  {
    id: "actions",
    label: "Actions",
    title: "Searchable Actions panel",
    description: "Press ⌘ K (Ctrl K on Windows) to open, reveal, open in terminal (⇧ ⌘ T), search web, copy path or name, or type to filter actions.",
    image: "/examples/reveal.webp",
    compactImage: "/examples/reveal-compact.webp",
    alt: "Beam’s searchable Actions panel showing Open, Reveal in Finder, Open in Terminal highlighted, Search Web, Copy Path, Copy Name, and Search Scope",
  },
  {
    id: "settings",
    label: "Settings",
    title: "Searchable Settings",
    description: "Record custom hotkeys, pick your default terminal, toggle Open at login, adjust opacity, and manage search scope from one compact window.",
    image: "/examples/settings.webp",
    compactImage: "/examples/settings-compact.webp",
    alt: "Beam’s compact searchable Settings window showing General hotkeys, Open at login, and Default terminal selection",
  },
];

const AUTO_SCROLL_MS = 4500;

export function Examples() {
  const track = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(examples[0].id);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const rail = track.current;
    if (!rail) return;

    function selectVisiblePanel() {
      if (!rail?.clientWidth) return;
      const index = Math.round(rail.scrollLeft / rail.clientWidth);
      const visible = examples[index];
      if (visible) setSelected(visible.id);
    }

    if ("onscrollend" in document) {
      rail.addEventListener("scrollend", selectVisiblePanel);
      return () => rail.removeEventListener("scrollend", selectVisiblePanel);
    }

    let pending: number;
    function afterScroll() {
      window.clearTimeout(pending);
      pending = window.setTimeout(selectVisiblePanel, 140);
    }

    rail.addEventListener("scroll", afterScroll, { passive: true });
    return () => {
      window.clearTimeout(pending);
      rail.removeEventListener("scroll", afterScroll);
    };
  }, []);

  function scrollToTab(id: string) {
    setSelected(id);
    const rail = track.current;
    if (!rail) return;
    const index = examples.findIndex((example) => example.id === id);
    if (index < 0) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    rail.scrollTo({
      left: index * rail.clientWidth,
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }

  useEffect(() => {
    if (paused) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const timer = window.setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      const currentIndex = examples.findIndex((example) => example.id === selected);
      const next = examples[(currentIndex + 1) % examples.length];
      if (next) scrollToTab(next.id);
    }, AUTO_SCROLL_MS);

    return () => window.clearTimeout(timer);
  }, [selected, paused]);

  return (
    <Tabs.Root
      value={selected}
      onValueChange={scrollToTab}
      orientation="horizontal"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
    >
      <div className="example-header">
        <h2 id="features-title" className="section-title">See Beam at work</h2>
        <Tabs.List aria-label="Beam examples" className="flex max-w-full border-b border-border">
          {examples.map(({ id, label }) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className="-mb-px inline-flex min-h-11 cursor-pointer items-center border-b-2 border-transparent px-3.5 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground data-[state=active]:border-foreground data-[state=active]:text-foreground sm:px-4"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
      </div>
      <div className="example-track" ref={track} tabIndex={-1}>
        {examples.map(({ id, title, description, image, compactImage, alt }) => {
          const active = selected === id;
          return (
            <Tabs.Content key={id} value={id} forceMount inert={!active} aria-hidden={!active} tabIndex={active ? 0 : -1} className="example-panel">
              <figure>
                <div className="launcher-stage example-stage">
                  <picture>
                    <source media="(max-width: 639px)" srcSet={compactImage} />
                    <Image src={image} alt={alt} width={1392} height={720} draggable={false} />
                  </picture>
                </div>
                <figcaption className="example-caption">
                  <span className="font-semibold">{title}</span>
                  <span className="text-muted-foreground">{description}</span>
                </figcaption>
              </figure>
            </Tabs.Content>
          );
        })}
      </div>
    </Tabs.Root>
  );
}
