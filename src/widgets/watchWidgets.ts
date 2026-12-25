import { listen } from "@tauri-apps/api/event";
import { errorMessage } from "../preferences-client";

// Subscribe before the first read. A late response must never replace newer state.
export function watchWidgets<T>(read: () => Promise<T>, update: (snapshot: T) => void, fail: (message: string) => void) {
  let active = true;
  let request = 0;
  async function refresh() {
    if (!active) return;
    const id = ++request;
    try {
      const snapshot = await read();
      if (active && id === request) update(snapshot);
    } catch (reason) {
      if (active && id === request) fail(errorMessage(reason));
    }
  }
  const subscription = listen("beam://widgets-changed", refresh);
  void subscription.then(refresh, reason => { if (active) fail(errorMessage(reason)); });
  return () => {
    active = false;
    void subscription.then(stop => stop(), () => {});
  };
}
