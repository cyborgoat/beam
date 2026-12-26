"use client";

import { Maximize, Pause, Play } from "lucide-react";
import { useEffect } from "react";
import type { useDemoVideo } from "./use-demo-video";

type Props = {
  player: ReturnType<typeof useDemoVideo>;
  play: string;
  pause: string;
  fullscreen: string;
};

export function DemoControls({ player, play, pause, fullscreen }: Props) {
  const { element, paused, setPaused } = player;
  const video = element as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;

  useEffect(() => {
    if (!video) return;
    function restore() {
      if (video && document.fullscreenElement !== video) {
        video.controls = false;
        if (!document.hidden) setPaused(video.paused);
      }
    }
    video.addEventListener("fullscreenchange", restore);
    video.addEventListener("webkitendfullscreen", restore);
    return () => {
      video.removeEventListener("fullscreenchange", restore);
      video.removeEventListener("webkitendfullscreen", restore);
    };
  }, [video, setPaused]);

  async function expand() {
    if (!video) return;
    // Keep the same playback position and offer a scrubber for longer workflows.
    video.controls = true;
    try {
      if (document.fullscreenEnabled) await video.requestFullscreen();
      else video.webkitEnterFullscreen?.();
    } catch {
      video.controls = false;
    }
  }

  return (
    <div className="demo-controls">
      <button type="button" aria-label={paused ? play : pause} onClick={() => setPaused(value => !value)}>
        {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
      </button>
      {video && (document.fullscreenEnabled || video.webkitEnterFullscreen) && (
        <button type="button" aria-label={fullscreen} title={fullscreen} onClick={expand}>
          <Maximize size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
