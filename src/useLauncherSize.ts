import { useLayoutEffect, useRef, type RefObject } from "react";
import { sideWidth, widthEvent } from "./ai/sideWidth";
import { commands } from "./bindings";
import { errorMessage } from "./preferences-client";

// Resize the native window once, before expanding or after contracting.
// Interpolate the visible frame inside it so text stays sharp at every size.
export function useLauncherSize(
  launcher: RefObject<HTMLElement | null>, native: boolean, expanded: boolean, report: (error: string) => void,
) {
  const previous = useRef({ expanded: false, height: 0, shiftY: 0 });
  useLayoutEffect(() => {
    const root = launcher.current;
    if (!native || !root) return;
    const before = previous.current;
    const shell = root.querySelector<HTMLElement>(".launcher-shell");
    const panel = shell?.querySelector<HTMLElement>(":scope > .ext-view");
    const chat = shell?.querySelector<HTMLElement>(":scope > .ext-side-chat");
    let active = true;
    let height = 0;
    let resize = Promise.resolve();
    let width = sideWidth();
    const changeWidth = (event: Event) => {
      width = (event as CustomEvent<number>).detail;
      const requested = width;
      resize = resize.then(async () => {
        if (active && expanded && height && width === requested)
          await commands.resizeLauncher(height, true, width);
      }).catch(reason => { if (active) report(errorMessage(reason)); });
    };
    window.addEventListener(widthEvent, changeWidth);
    const animations: Animation[] = [];
    const observe = () => observer.observe(root, { box: "border-box" });
    const observer = new ResizeObserver(() => {
      const nextHeight = Math.ceil(root.getBoundingClientRect().height);
      previous.current = { ...previous.current, expanded, height: nextHeight };
      if (height === nextHeight) return;
      height = nextHeight;
      resize = resize.then(async () => {
        if (active && height === nextHeight) await commands.resizeLauncher(nextHeight, expanded, width);
      }).catch(reason => { if (active) report(errorMessage(reason)); });
    });

    function clear() {
      for (const animation of animations) animation.cancel();
      if (shell) delete shell.dataset.zoom;
    }

    const start = async () => {
      if (!shell || !panel || !chat || !before.height || expanded === before.expanded ||
          matchMedia("(prefers-reduced-motion: reduce)").matches) return observe();
      const target = root.offsetHeight;
      const from = panel.offsetHeight + before.height - target;
      const to = panel.offsetHeight;
      const timing: KeyframeAnimationOptions = {
        duration: 230, easing: "cubic-bezier(.22,.74,.22,1)", fill: "both",
      };
      const frame = (size: number) => ({ height: size + "px", minHeight: size + "px", maxHeight: size + "px" });
      const compact = { marginInline: "max(0px, 50vw - 348px)", paddingRight: "0px" };
      const wide = { marginInline: "0px", paddingRight: "max(0px, 100vw - 696px)" };
      shell.dataset.zoom = "";
      animations.push(
        panel.animate([frame(from), frame(to)], timing),
        shell.animate(expanded ? [compact, wide] : [wide, compact], timing),
        chat.animate([{ opacity: 0, transform: "translateX(12px)" }, { opacity: 1, transform: "none" }],
          { ...timing, direction: expanded ? "normal" : "reverse" }),
      );
      for (const animation of animations) animation.pause();
      let shiftY = before.shiftY;
      if (expanded) {
        const top = window.screenY;
        await commands.resizeLauncher(target, true, width);
        if (!active) return;
        height = target;
        shiftY = top - window.screenY;
      }
      const offset = { transform: "translateY(" + shiftY + "px)" };
      const origin = { transform: "none" };
      animations.push(shell.animate(expanded ? [offset, origin] : [origin, offset], timing));
      previous.current = { expanded, height: target, shiftY };
      for (const animation of animations) animation.play();
      await animations[0].finished;
      if (!active) return;
      if (!expanded) {
        await commands.resizeLauncher(target, false, null);
        if (!active) return;
        height = target;
      }
      clear();
      observe();
    };

    void start().catch(reason => {
      if (!active) return;
      clear();
      observe();
      report(errorMessage(reason));
    });
    return () => {
      active = false;
      window.removeEventListener(widthEvent, changeWidth);
      observer.disconnect();
      clear();
    };
  }, [launcher, native, expanded, report]);
}
