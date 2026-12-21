import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

type Surface = "search" | "composer";
type Origin = { kind: Surface; rect: DOMRect; label: string; height: number };

// Search and chat belong to different React trees. Measure before swapping trees,
// then animate a decorative surface when the destination (possibly lazy) mounts.
export function useLauncherSurfaceTransition(launcher: RefObject<HTMLElement | null>) {
  const origin = useRef<Origin | null>(null);
  const flight = useRef<{ surface: HTMLElement; stop: () => void } | null>(null);
  const cancel = useCallback(() => {
    origin.current = null;
    flight.current?.stop();
  }, []);

  useLayoutEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    motion.addEventListener("change", cancel);
    window.addEventListener("blur", cancel);
    return () => {
      motion.removeEventListener("change", cancel);
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [cancel]);

  const capture = useCallback((kind: Surface) => {
    const root = launcher.current;
    const field = root?.querySelector<HTMLElement>(kind === "search" ? ".search-field" : "[data-inline-chat] .ext-prompt");
    const rect = (flight.current?.surface ?? field)?.getBoundingClientRect();
    const height = root?.offsetHeight;
    cancel();
    if (!height || !field || !rect?.width || !rect.height || !field.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const input = field.querySelector("input, textarea") as HTMLInputElement | HTMLTextAreaElement | null;
    origin.current = { kind, rect, label: input?.placeholder ?? "", height };
  }, [launcher, cancel]);

  const arrive = useCallback((kind: Surface, target: HTMLElement | null) => {
    const from = origin.current;
    const root = launcher.current;
    if (!from || !target || !root) return;
    origin.current = null;
    if (from.kind === kind) return;

    // Hold the native window open on return. Only the final size change reaches
    // the launcher's ResizeObserver, never a resize for each animation frame.
    const to = target.getBoundingClientRect();
    if (!to.width || !to.height) return;
    root.style.minHeight = from.height + "px";
    const surface = document.createElement("div");
    surface.className = "launcher-flight";
    surface.setAttribute("aria-hidden", "true");
    surface.inert = true;
    const label = document.createElement("span");
    label.textContent = from.label;
    surface.append(label);
    root.append(surface);
    Object.assign(surface.style, {
      left: to.x + "px", top: to.y + "px", width: to.width + "px", height: to.height + "px",
    });
    const start = from.rect;
    const transform = `translate(${start.x - to.x}px, ${start.y - to.y}px) scale(${start.width / to.width}, ${start.height / to.height})`;
    const timing = { duration: 260, easing: "cubic-bezier(.32,0,.18,1)" };
    const travel = surface.animate([
      { transform, borderRadius: kind === "composer" ? "16px" : "12px" },
      { transform: "none", borderRadius: kind === "composer" ? "12px" : "16px" },
    ], timing);
    const animations = [
      travel,
      label.animate({ opacity: [1, 0] }, { duration: 105, fill: "forwards" }),
      surface.animate([{ opacity: 1, offset: 0.58 }, { opacity: 0 }], { duration: timing.duration }),
      target.animate([{ opacity: 0 }, { opacity: 0, offset: 0.52 }, { opacity: 1 }], { duration: timing.duration }),
    ];
    const stop = () => {
      for (const animation of animations) animation.cancel();
      surface.remove();
      root.style.removeProperty("min-height");
      flight.current = null;
    };
    flight.current = { surface, stop };
    travel.onfinish = () => { if (flight.current?.surface === surface) stop(); };
  }, [launcher]);

  const searchRef = useCallback((node: HTMLDivElement | null) => arrive("search", node), [arrive]);
  const composerRef = useCallback((node: HTMLFormElement | null) => arrive("composer", node), [arrive]);
  return { capture, searchRef, composerRef };
}
