"use client";

import * as Tabs from "@radix-ui/react-tabs";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

const examples = [
  {
    id: "apps",
    label: "Apps",
    title: "Launch Calendar",
    description: "Type “cal” and choose Apps. Press Enter to open Calendar from Best Match.",
    image: "/examples/calendar.webp",
    compactImage: "/examples/calendar-compact.webp",
    alt: "Calendar selected as the best match for cal in Apps",
  },
  {
    id: "files",
    label: "Files",
    title: "Which brief?",
    description: "Type “brief” and switch to Files. The folder under each result tells you which PDF belongs to Field Notes.",
    image: "/examples/brief.webp",
    compactImage: "/examples/brief-compact.webp",
    alt: "Project Brief.pdf in Field Notes selected above Briefs and Design Brief.pdf in Downloads",
  },
  {
    id: "preview",
    label: "Preview",
    title: "How many copies?",
    description: "Press Shift+Space to check the print run in the PDF. It’s 2,400. Press Esc and you’re back at your results.",
    image: "/examples/preview.webp",
    compactImage: "/examples/preview-compact.webp",
    alt: "Beam preview of the Field Notes project brief showing a print run of 2,400 copies",
  },
  {
    id: "actions",
    label: "Actions",
    title: "Keep the brief close",
    description: "Press Command+K on Mac or Ctrl+K on Windows and choose Pin to Favorites. The file will appear whenever the search field is empty.",
    image: "/examples/reveal.webp",
    compactImage: "/examples/reveal-compact.webp",
    alt: "Actions for Project Brief.pdf include Preview, Pin to Favorites, Reveal in Finder and Open in Terminal",
  },
  {
    id: "settings",
    label: "Settings",
    title: "Make Beam feel familiar",
    description: "Type “beam settings” to change a shortcut, reorder search results or browse plugins.",
    image: "/examples/settings.webp",
    compactImage: "/examples/settings-compact.webp",
    alt: "General settings with hotkeys, search result order and sidebar entries for Plugins, Calculator and Quicklinks",
  },
];

const AUTO_SCROLL_MS = 4500;

export function Examples() {
  const track = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(examples[0].id);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;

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
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
    >
      <div className="example-header">
        <h2 id="features-title" className="section-title">Inside the launcher</h2>
        <Tabs.List aria-label="Beam examples" className="flex w-full flex-wrap justify-between border-b border-border sm:w-auto">
          {examples.map(({ id, label }) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className="-mb-px inline-flex min-h-11 cursor-pointer items-center border-b-2 border-transparent px-0.5 text-[13px] font-medium whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground data-[state=active]:border-foreground data-[state=active]:text-foreground sm:px-4 sm:text-sm"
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
                  <picture className={id === "settings" ? "settings-example" : undefined}>
                    <source media="(max-width: 639px)" srcSet={compactImage} />
                    <Image src={image} alt={alt} fill draggable={false} />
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
