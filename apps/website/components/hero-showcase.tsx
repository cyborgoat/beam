"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function HeroShowcase() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      video.pause();
      setPlaying(false);
      return;
    }
    void video.play().catch(() => setPlaying(false));
  }, []);

  function togglePlayback() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      video.pause();
      setPlaying(false);
    }
  }

  return (
    <figure className="launcher-stage hero-stage hero-video-stage">
      <video
        ref={videoRef}
        className="hero-video"
        autoPlay
        loop
        muted
        playsInline
        preload="metadata"
        poster="/launcher/beam-demo-poster.webp"
        aria-label="Animated preview of Beam’s unified launcher searching for notes, grouping results with pinned web search, opening the searchable Actions panel to filter Open in Terminal and Copy Path, and showing inline toast confirmation"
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
