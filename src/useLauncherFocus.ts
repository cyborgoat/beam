import { useEffectEvent, useLayoutEffect, type KeyboardEvent as ReactKeyboardEvent } from "react";

export type LauncherKey = ReactKeyboardEvent<HTMLElement> | KeyboardEvent;

export function ignoreKey(event: LauncherKey) {
  const native = "nativeEvent" in event ? event.nativeEvent : event;
  return event.defaultPrevented || native.isComposing || native.keyCode === 229;
}

// Clicking blank space or removing a focused element can leave the document
// body focused. That first key never bubbles through the React launcher tree.
export function useFocusRecovery(
  enabled: boolean,
  target: () => HTMLElement | null,
  handleKey: (event: LauncherKey) => void,
  mode: "all" | "escape" = "all",
) {
  const recover = useEffectEvent((event: Event) => {
    if (!enabled || document.activeElement !== document.body) return;
    if (event instanceof KeyboardEvent && (event.target !== document.body || ignoreKey(event) || event.key === "Tab")) return;
    // A click on a preset or blank space can blur an editor in WebKit.
    // Honor Escape without taking focus from the next field or moving a caret.
    if (mode === "escape") {
      if (event instanceof KeyboardEvent && event.key === "Escape") handleKey(event);
      return;
    }
    if (window.getSelection()?.isCollapsed === false) return;
    const field = target();
    if (!field?.isConnected) return;
    field.focus({ preventScroll: true });
    if (event instanceof KeyboardEvent && document.activeElement === field) handleKey(event);
  });

  useLayoutEffect(() => {
    window.addEventListener("focus", recover);
    window.addEventListener("click", recover);
    window.addEventListener("keydown", recover);
    return () => {
      window.removeEventListener("focus", recover);
      window.removeEventListener("click", recover);
      window.removeEventListener("keydown", recover);
    };
  }, []);
}
