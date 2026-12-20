"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const examples = [
  {
    id: "apps",
    label: "Instant",
    title: "Apps, math and web shortcuts",
    description: "Type “vsc” to launch VS Code, “2400 * 3.85” for an instant answer you can copy, or “wiki lunar eclipse” to search Wikipedia with Quicklinks.",
    video: "/examples/apps",
    poster: "/examples/apps-poster.webp",
    alt: "Beam launching Visual Studio Code by initials, computing 2400 * 3.85 = 9,240 inline, and searching Wikipedia with Quicklinks",
  },
  {
    id: "files",
    label: "Filters",
    title: "Narrow results as you type",
    description: "Combine keywords with ext:pdf and in:documents to filter straight to Project Brief.pdf inside Field Notes.",
    video: "/examples/files",
    poster: "/examples/files-poster.webp",
    alt: "Filtering brief with ext:pdf and in:documents narrows results to Project Brief.pdf and Field Notes Proof.pdf",
  },
  {
    id: "preview",
    label: "Preview",
    title: "Read the brief before opening",
    description: "Press Shift+Space to preview a multi-page PDF with route maps and specs, flip pages right inside Beam, then press Esc to return.",
    video: "/examples/preview",
    poster: "/examples/preview-poster.webp",
    alt: "Two-page Field Notes Lakewood Trail Guide PDF preview showing a topographic route map, 2,400 print run spec, and page 2 elevation chart",
  },
  {
    id: "actions",
    label: "Favorites",
    title: "Keep key items one shortcut away",
    description: "Press Command+K on Mac or Ctrl+K on Windows to filter Actions and pin Project Brief.pdf to your empty-bar Favorites view.",
    video: "/examples/actions",
    poster: "/examples/actions-poster.webp",
    alt: "Filtering Actions to Pin to Favorites and clearing the search bar to reveal pinned apps, files, folders and Quicklinks",
  },
  {
    id: "settings",
    label: "Settings",
    title: "Calm by default, easy to tune",
    description: "Search General hotkeys, adjust Dark, Light, System appearance and launcher opacity, or manage built-in and catalog plugins.",
    video: "/examples/settings",
    poster: "/examples/settings-poster.webp",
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
  const [videoPaused, setVideoPaused] = useState(false);
  const autoAdvancePaused = hovered || focused;

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      setVideoPaused(true);
      for (const example of examples) videoRefs.current[example.id]?.pause();
      return;
    }
    for (const example of examples) {
      const video = videoRefs.current[example.id];
      if (!video) continue;
      if (example.id === selected && !videoPaused) {
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    }
  }, [selected, videoPaused]);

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
    if (nextVideo && !reducedMotion && !videoPaused) {
      if (nextVideo.readyState >= 1) nextVideo.currentTime = 0;
      void nextVideo.play().catch(() => {});
    }
  }

  function togglePlayback() {
    const activeVideo = videoRefs.current[selected];
    if (!activeVideo) return;
    if (videoPaused || activeVideo.paused) {
      setVideoPaused(false);
      void activeVideo.play().catch(() => {});
    } else {
      setVideoPaused(true);
      activeVideo.pause();
    }
  }

  useEffect(() => {
    if (autoAdvancePaused) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const timer = window.setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      const currentIndex = examples.findIndex((example) => example.id === selected);
      const next = examples[(currentIndex + 1) % examples.length];
      if (next) scrollToTab(next.id);
    }, AUTO_SCROLL_MS);

    return () => window.clearTimeout(timer);
  }, [selected, autoAdvancePaused]);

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
        <Tabs.List aria-label="Beam examples" className="relative flex w-full max-w-[27rem] border-b border-border">
          {examples.map(({ id, label }) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className="min-h-11 min-w-0 flex-1 cursor-pointer rounded-full text-[13px] font-medium text-muted-foreground hover:text-foreground focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-slate-500 data-[state=active]:text-foreground motion-safe:transition-colors max-[359px]:text-xs sm:text-sm"
            >
              {label}
            </Tabs.Trigger>
          ))}
          <span
            aria-hidden="true"
            className="example-indicator pointer-events-none absolute -bottom-px left-0 h-0.5 rounded-full bg-foreground motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out"
            style={{
              width: `${100 / examples.length}%`,
              transform: `translateX(${examples.findIndex(example => example.id === selected) * 100}%)`,
            }}
          />
        </Tabs.List>
      </div>
      <div className="example-track" ref={track} tabIndex={-1}>
        {examples.map(({ id, title, description, video, poster, alt }) => {
          const active = selected === id;
          return (
            <Tabs.Content key={id} value={id} forceMount inert={!active} aria-hidden={!active} tabIndex={active ? 0 : -1} className="example-panel">
              <figure>
                <div className="launcher-stage example-video-stage">
                  <video
                    ref={(el) => { videoRefs.current[id] = el; }}
                    className="example-video"
                    autoPlay={active}
                    loop
                    muted
                    playsInline
                    preload="auto"
                    poster={poster}
                    aria-label={alt}
                    onCanPlay={(event) => {
                      if (active && !videoPaused && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
                        void event.currentTarget.play().catch(() => {});
                      }
                    }}
                  >
                    <source src={`${video}.webm`} type="video/webm" />
                    <source src={`${video}.mp4`} type="video/mp4" />
                  </video>
                  <button
                    type="button"
                    className="hero-video-toggle"
                    aria-label={videoPaused ? "Play preview video" : "Pause preview video"}
                    onClick={togglePlayback}
                  >
                    {videoPaused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
                  </button>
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
