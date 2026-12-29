"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { DemoControls } from "./demo-controls";
import { useDemoVideo } from "./use-demo-video";

export function HeroShowcase({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const player = useDemoVideo();

  return (
    <figure className="launcher-stage hero-stage hero-video-stage">
      <video
        ref={player.video}
        className="hero-video"
        loop
        muted
        playsInline
        preload="metadata"
        poster="/launcher/beam-demo-poster.webp"
        aria-label={t("A search for “forma” finds the design review PDF. After previewing it, the user asks Beam AI when the review is. A sample task shows the review is Thursday at 2 PM and the deck is due by noon.")}
      >
        <source src="/launcher/beam-demo.webm" type="video/webm" />
        <source src="/launcher/beam-demo.mp4" type="video/mp4" />
      </video>
      <DemoControls player={player} play={t("Play launcher tour")} pause={t("Pause launcher tour")}
        fullscreen={t("Watch the launcher tour fullscreen")} />
    </figure>
  );
}
