"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import * as Tabs from "@radix-ui/react-tabs";
import { Pause, Play } from "lucide-react";
import { useRef, useState } from "react";
import { getExamples } from "@/lib/examples";
import { useDemoVideo } from "./use-demo-video";

export function Examples({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const examples = getExamples(t);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [selected, select] = useState(examples[0].id);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const { video, paused, setPaused, reduced } = useDemoVideo();
  const index = examples.findIndex(example => example.id === selected);
  const loop = hovered || focused || reduced;

  return (
    <>
      <h2 id="features-title" className="section-title">{t("Inside the launcher")}</h2>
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
        <Tabs.List aria-label={t("Beam examples")} className="example-list">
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
            select(examples[next].id);
          }}
        >
          {examples.map(({ id, alt }) => (
            <Tabs.Content key={id} value={id} className="example-panel">
              <video
                ref={selected === id ? video : undefined}
                loop={loop}
                onEnded={() => { if (!loop) select(examples[(index + 1) % examples.length].id); }}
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
            aria-label={paused ? t("Play preview video") : t("Pause preview video")}
            onClick={() => setPaused(value => !value)}
          >
            {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          </button>
        </div>
      </Tabs.Root>
    </>
  );
}
