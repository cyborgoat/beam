"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { examples } from "@/lib/examples";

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
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      timer = window.setTimeout(() => setSelected(examples[(index + 1) % examples.length].id), AUTO_ADVANCE_MS);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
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
