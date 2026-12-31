import { useSyncExternalStore } from "react";

export const chatFontSizes = ["13", "14", "15", "16", "17", "18", "20", "22", "24"];
export const defaultChatFontSize = "16";
const key = "beam.ai.chatFontSize";
const changed = "beam:chat-font-size";
let sessionSize: string | undefined;

function readSize() {
  if (sessionSize) return sessionSize;
  try {
    const value = localStorage.getItem(key);
    if (value && chatFontSizes.includes(value)) return value;
  } catch { /* Storage may be disabled. */ }
  return defaultChatFontSize;
}

export function setChatFontSize(value: string) {
  if (!chatFontSizes.includes(value)) return;
  try {
    if (value === defaultChatFontSize) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    sessionSize = undefined;
  } catch {
    sessionSize = value;
  }
  window.dispatchEvent(new Event(changed));
}

function subscribe(notify: () => void) {
  function sync(event: StorageEvent) {
    if (event.key === key || event.key === null) {
      sessionSize = undefined;
      notify();
    }
  }
  window.addEventListener("storage", sync);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener(changed, notify);
  };
}

export function useChatFontSize() {
  return useSyncExternalStore(subscribe, readSize);
}
