"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { useEffect, useRef, useState } from "react";

const examples = [
  {
    id: "apps",
    label: "Instant",
    title: "Apps, math and web shortcuts",
    description: "Type “vsc” to launch VS Code, “2400 * 3.85” for an instant answer you can copy, or “wiki lunar eclipse” to search Wikipedia with Quicklinks.",
    video: "/examples/apps",
    poster: "/examples/calendar.webp",
    alt: "Beam launching Visual Studio Code by initials, computing 2400 * 3.85 = 9,240 inline, and searching Wikipedia with Quicklinks",
  },
  {
    id: "files",
    label: "Filters",
    title: "Narrow results as you type",
    description: "Combine keywords with ext:pdf and in:documents to filter straight to Project Brief.pdf inside Field Notes.",
    video: "/examples/files",
    poster: "/examples/brief.webp",
    alt: "Filtering brief with ext:pdf and in:documents narrows results to Project Brief.pdf and Field Notes Proof.pdf",
  },
  {
    id: "preview",
    label: "Preview",
    title: "Read the brief before opening",
    description: "Press Shift+Space to preview a multi-page PDF with route maps and specs, flip pages right inside Beam, then press Esc to return.",
    video: "/examples/preview",
    poster: "/examples/preview.webp",
    alt: "Two-page Field Notes Lakewood Trail Guide PDF preview showing a topographic route map, 2,400 print run spec, and page 2 elevation chart",
  },
  {
    id: "actions",
    label: "Favorites",
    title: "Keep key items one shortcut away",
    description: "Press Command+K on Mac or Ctrl+K on Windows to filter Actions and pin Project Brief.pdf to your empty-bar Favorites view.",
    video: "/examples/actions",
    poster: "/examples/reveal.webp",
    alt: "Filtering Actions to Pin to Favorites and clearing the search bar to reveal pinned apps, files, folders and Quicklinks",
  },
  {
    id: "settings",
    label: "Settings",
    title: "Calm by default, easy to tune",
    description: "Search General hotkeys, adjust Dark, Light, System appearance and launcher opacity, or manage built-in and catalog plugins.",
    video: "/examples/settings",
    poster: "/examples/settings.webp",
    alt: "Beam Settings touring General hotkeys and Search Ranking, Appearance theme cards with opacity slider, and Installed plugins",
  },
];

const AUTO_SCROLL_MS = 6000;

export function Examples() {
  const track = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const [selected, setSelected] = useState(examples[0].id);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const example of examples) {
      const video = videoRefs.current[example.id];
      if (!video) continue;
      if (example.id === selected && !reducedMotion && !paused) {
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    }
  }, [selected, paused]);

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
    const nextVideo = videoRefs.current[id];
    if (nextVideo && !reducedMotion) {
      nextVideo.currentTime = 0;
    }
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
        {examples.map(({ id, title, description, video, poster, alt }) => {
          const active = selected === id;
          return (
            <Tabs.Content key={id} value={id} forceMount inert={!active} aria-hidden={!active} tabIndex={active ? 0 : -1} className="example-panel">
              <figure>
                <div className="launcher-stage example-stage example-video-stage">
                  <video
                    ref={(el) => { videoRefs.current[id] = el; }}
                    className="example-video"
                    loop
                    muted
                    playsInline
                    preload={id === examples[0].id ? "metadata" : "none"}
                    poster={poster}
                    aria-label={alt}
                  >
                    <source src={`${video}.webm`} type="video/webm" />
                    <source src={`${video}.mp4`} type="video/mp4" />
                  </video>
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
