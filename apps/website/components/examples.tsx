"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { AppWindow, Eye, FolderSearch, Pause, Play, SlidersHorizontal, Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const examples = [
  {
    id: "apps",
    icon: AppWindow,
    title: "Launch apps instantly",
    description: "Type “vsc” to open VS Code. The same search bar handles calculations and web shortcuts.",
    alt: "Beam finds VS Code, calculates 2400 × 3.85 and looks up a lunar eclipse on Wikipedia.",
  },
  {
    id: "files",
    icon: FolderSearch,
    title: "Search and filter files",
    description: "Type “brief ext:pdf in:documents” to find matching PDFs in your Documents folder.",
    alt: "Adding file type and folder filters narrows the results to two PDF files.",
  },
  {
    id: "preview",
    icon: Eye,
    title: "Preview documents",
    description: "Press Shift+Space to flip through a PDF in Beam. Press Esc to return to your results.",
    alt: "Beam previews a trail guide with a route map on the first page and an elevation chart on the second.",
  },
  {
    id: "actions",
    icon: Star,
    title: "Pin your favorites",
    description: "Press Command+K on Mac or Ctrl+K on Windows and choose Pin to Favorites to keep a file handy.",
    alt: "Project Brief.pdf is pinned from Actions and appears in Favorites when the search field clears.",
  },
  {
    id: "settings",
    icon: SlidersHorizontal,
    title: "Customize Beam",
    description: "Change your shortcuts, adjust the launcher’s appearance or choose which plugins to use.",
    alt: "Beam Settings shows keyboard shortcuts, theme and opacity controls, and installed plugins.",
  },
];

const AUTO_ADVANCE_MS = 6000;

export function Examples() {
  const videos = useRef<Record<string, HTMLVideoElement | null>>({});
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [selected, setSelected] = useState(examples[0].id);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [paused, setPaused] = useState(true);
  const index = examples.findIndex(example => example.id === selected);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    function updateMotion() {
      setReducedMotion(media.matches);
      setPaused(media.matches);
    }
    updateMotion();
    media.addEventListener("change", updateMotion);
    return () => media.removeEventListener("change", updateMotion);
  }, []);

  useEffect(() => {
    const video = videos.current[selected];
    if (video && video.currentTime > 0) video.currentTime = 0;
  }, [selected]);

  useEffect(() => {
    const video = videos.current[selected];
    if (!video || paused) return;
    let active = true;
    void video.play().catch(() => {
      if (active) setPaused(true);
    });
    return () => {
      active = false;
      video.pause();
    };
  }, [selected, paused]);

  useEffect(() => {
    if (hovered || focused || paused || reducedMotion) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") setSelected(examples[(index + 1) % examples.length].id);
    }, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [index, hovered, focused, paused, reducedMotion]);

  return (
    <>
      <h2 id="features-title" className="section-title">Inside the launcher</h2>
      <Tabs.Root
        className="example-layout"
        value={selected}
        onValueChange={setSelected}
        orientation="vertical"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocusCapture={() => setFocused(true)}
        onBlurCapture={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
        }}
      >
        <Tabs.List aria-label="Beam examples" className="example-list">
          {examples.map(({ id, title, description, icon: Icon }) => (
            <Tabs.Trigger key={id} value={id} className="example-choice">
              <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
              <span>
                <span className="example-title">{title}</span>
                <span className="example-description" aria-hidden={selected !== id}>
                  <span>{description}</span>
                </span>
              </span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <div
          className="launcher-stage example-stage"
          onTouchStart={event => {
            const touch = event.touches[0];
            touchStart.current = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
          }}
          onTouchEnd={event => {
            const start = touchStart.current;
            touchStart.current = null;
            if (!start) return;
            const touch = event.changedTouches[0];
            const dx = touch.clientX - start.x;
            if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(touch.clientY - start.y)) return;
            const next = (index + (dx < 0 ? 1 : -1) + examples.length) % examples.length;
            setSelected(examples[next].id);
          }}
        >
          {examples.map(({ id, alt }) => (
            <Tabs.Content key={id} value={id} forceMount inert={selected !== id} className="example-panel">
              <video
                ref={el => { videos.current[id] = el; }}
                loop
                muted
                playsInline
                preload="metadata"
                poster={`/examples/${id}-poster.webp`}
                aria-label={alt}
              >
                <source src={`/examples/${id}.webm`} type="video/webm" />
                <source src={`/examples/${id}.mp4`} type="video/mp4" />
              </video>
            </Tabs.Content>
          ))}
          <button
            type="button"
            className="hero-video-toggle"
            aria-label={paused ? "Play preview video" : "Pause preview video"}
            onClick={() => setPaused(value => !value)}
          >
            {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          </button>
        </div>
      </Tabs.Root>
    </>
  );
}
