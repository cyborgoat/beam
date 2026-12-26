"use client";

import { useEffect, useState } from "react";

// Keep the viewer's pause choice separate from a temporarily hidden player.
export function useDemoVideo() {
  const [el, video] = useState<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(true);
  const [reduced, setReduced] = useState(true);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    function update() {
      setReduced(motion.matches);
      setPaused(motion.matches);
    }
    update();
    motion.addEventListener("change", update);
    return () => motion.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!el) return;
    let onscreen = false;
    function update() {
      const active = onscreen && !document.hidden;
      if (!active) el?.pause();
      setVisible(active);
    }
    const observer = new IntersectionObserver(([entry]) => {
      onscreen = entry.intersectionRatio >= 0.35;
      update();
    }, { threshold: 0.35 });
    observer.observe(el);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      el.pause();
    };
  }, [el]);

  useEffect(() => {
    if (!el) return;
    if (!visible || paused) {
      el.pause();
      return;
    }
    let active = true;
    void el.play().catch(() => { if (active) setPaused(true); });
    return () => { active = false; };
  }, [el, paused, visible]);

  return { video, element: el, paused, setPaused, visible, reduced };
}
