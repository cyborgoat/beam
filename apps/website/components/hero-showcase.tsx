"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { Pause, Play } from "lucide-react";
import { useDemoVideo } from "./use-demo-video";

export function HeroShowcase({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const { video, paused, setPaused } = useDemoVideo();

  return (
    <figure className="launcher-stage hero-stage hero-video-stage">
      <video
        ref={video}
        className="hero-video"
        loop
        muted
        playsInline
        preload="metadata"
        poster="/launcher/beam-demo-poster.webp"
        aria-label={t("Beam opens on Favorites, finds Maps, shows files and a saved link for a trail guide, then finds the command to toggle a desktop widget.")}
      >
        <source src="/launcher/beam-demo.webm" type="video/webm" />
        <source src="/launcher/beam-demo.mp4" type="video/mp4" />
      </video>
      <button
        type="button"
        className="hero-video-toggle"
        aria-label={paused ? t("Play launcher tour") : t("Pause launcher tour")}
        onClick={() => setPaused(value => !value)}
      >
        {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
      </button>
    </figure>
  );
}
