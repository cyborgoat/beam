"use client";

import * as Tabs from "@radix-ui/react-tabs";
import { BeamAIIcon } from "./beam-ai-icon";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { examples as previews } from "@/lib/examples";
import { AiShowcase } from "./ai-showcase";

const ai = {
  id: "ai",
  icon: BeamAIIcon,
  title: "Beam AI",
  description: "Type “ai” to ask a question. Connect your own model to summarize notes or review changes to your tasks.",
};
const examples = [previews[0], ai, ...previews.slice(1)];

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
  const showingAI = selected === ai.id;

  useEffect(() => {
    function followLink() {
      if (window.location.hash === "#ai") setSelected(ai.id);
      if (window.location.hash === "#features") setSelected(examples[0].id);
    }
    followLink();
    window.addEventListener("hashchange", followLink);
    return () => window.removeEventListener("hashchange", followLink);
  }, []);

  function select(id: string) {
    if (id !== ai.id && window.location.hash === "#ai") {
      window.history.replaceState(window.history.state, "", "#features");
    }
    setSelected(id);
  }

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
    // The longer AI demos open on demand, outside the short preview rotation.
    if (showingAI || hovered || focused || paused || reducedMotion) return;
    const next = previews[(previews.findIndex(item => item.id === selected) + 1) % previews.length].id;
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      timer = window.setTimeout(() => setSelected(next), AUTO_ADVANCE_MS);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [selected, showingAI, hovered, focused, paused, reducedMotion]);

  return (
    <>
      <h2 id="features-title" className="section-title"><span id="ai">Inside the launcher</span></h2>
      <Tabs.Root
        className="example-layout"
        value={selected}
        onValueChange={select}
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
                <span className="example-title">
                  {title}
                  {id === ai.id && <span className="ai-badge">Built in</span>}
                </span>
                <span className="example-description" aria-hidden={selected !== id}>
                  <span>{description}</span>
                </span>
              </span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {showingAI ? (
          <Tabs.Content value={ai.id} className="ai-preview">
            <AiShowcase autoPlay={!paused && !reducedMotion} />
          </Tabs.Content>
        ) : (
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
              select(examples[next].id);
            }}
          >
            {previews.map(({ id, alt }) => (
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
        )}
      </Tabs.Root>
    </>
  );
}
