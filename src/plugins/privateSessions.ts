import type { PluginView } from "@beam/plugin-sdk";
import type { PluginSession, PluginSessionCallbacks } from "./runtime";

export function readMaskedValues(root: HTMLElement | null) {
  const inputs = root?.querySelectorAll<HTMLInputElement>(".ext-form input[data-masked-field]");
  return inputs?.length
    ? Object.fromEntries(Array.from(inputs, input => [input.dataset.maskedField!, input.value]))
    : undefined;
}

export function draftInput(root: HTMLElement | null) {
  // Check the actual form as well as the worker state. A navigation event can
  // already have reached the worker while the previous DOM is still mounted.
  if (root?.dataset.privateSession !== "draft") return;
  return { dirty: !!root.querySelector(".ext-form[data-edited]"), maskedValues: readMaskedValues(root) };
}

const parked = new Map<string, { session: PluginSession; expires: number; timer: number }>();
const silent = () => {};
export const inactive: PluginSessionCallbacks = {
  onRender: silent, onLoading: silent, onLoaded: silent, onError: silent, onToast: silent, onPop: silent,
};

function remove(id: string) {
  const entry = parked.get(id);
  if (entry) {
    window.clearTimeout(entry.timer);
    parked.delete(id);
  }
  return entry;
}

export function forgetPrivateSession(id: string) {
  remove(id)?.session.terminate();
}

function resumable(view?: PluginView) {
  return view?.privateSession === "open" || view?.privateSession === "draft";
}

export function park(session: PluginSession, input?: ReturnType<typeof draftInput>) {
  if (!resumable(session.currentView)) return session.terminate();
  const id = session.pluginId;
  forgetPrivateSession(id);
  const expire = () => {
    if (parked.get(id)?.session === session) forgetPrivateSession(id);
  };
  parked.set(id, { session, expires: Date.now() + 60_000, timer: window.setTimeout(expire, 60_000) });
  session.bind({
    ...inactive,
    onRender(view) { if (!resumable(view)) expire(); },
    onError: expire,
  });
  session.dispatch({ type: "action", actionId: "session.suspend", payload: input });
}

export function resume(id: string, command: string, callbacks: PluginSessionCallbacks) {
  const entry = remove(id);
  if (!entry) return;
  const { session, expires } = entry;
  if (Date.now() >= expires || command !== session.commandId || !resumable(session.currentView)) {
    session.terminate();
    return;
  }

  // refresh() rechecks the installed revision. If it remounts, use the new
  // worker normally. Otherwise wait for the plugin to revalidate its storage.
  let resumeId: number | undefined;
  session.bind({
    ...inactive,
    onLoading() {
      session.bind(callbacks);
      callbacks.onLoading();
    },
    onLoaded(bundle) {
      callbacks.onLoaded(bundle);
      resumeId = session.dispatch({ type: "action", actionId: "session.resume" });
    },
    onRender(view, eventId) {
      if (resumeId === undefined || eventId !== resumeId) return;
      session.bind(callbacks);
      callbacks.onRender(view, eventId);
    },
    onError(message) {
      session.terminate();
      callbacks.onError(message, true);
    },
  });
  return session;
}
