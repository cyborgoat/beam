"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function HeroShowcase() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!media.matches) void video.play().catch(() => {});
    function onChange() {
      if (media.matches) video?.pause();
    }
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  function togglePlayback() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
  }

  return (
    <figure className="launcher-stage hero-stage hero-video-stage">
      <video
        ref={videoRef}
        className="hero-video"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        loop
        muted
        playsInline
        preload="metadata"
        poster="/launcher/beam-demo-poster.webp"
        aria-label="Animated 60 fps preview of Beam calculating 2400 * 3.85 instantly, filtering Project Brief.pdf with brief ext:pdf, opening Actions to copy the path with toast confirmation, and searching plugins to show its matching Plugins settings icon"
      >
        <source src="/launcher/beam-demo.webm" type="video/webm" />
        <source src="/launcher/beam-demo.mp4" type="video/mp4" />
      </video>
      <button
        type="button"
        className="hero-video-toggle"
        aria-label={playing ? "Pause preview video" : "Play preview video"}
        onClick={togglePlayback}
      >
        {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
      </button>
    </figure>
  );
}
