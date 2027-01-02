import { emitTo, listen, TauriEvent, type UnlistenFn } from "@tauri-apps/api/event";
import type { PluginEvent, PluginView } from "@beam/plugin-sdk";
import { commands, type PluginBundle, type PluginNotification, type TabTransfer } from "../bindings";
import { t } from "../i18n";
import { draftInput, park } from "./privateSessions";
import { PluginSession, type PluginSessionCallbacks } from "./runtime";

// The native transfer contains only a random rendezvous name. One worker stays
// in the launcher. Only rendered views and UI events cross the window boundary.
export type PrivateWindow = { channel: string; request: TabTransfer };
type Input = { type: "ready" } | { type: "event"; event: PluginEvent; id: number } |
  { type: "leave"; draft?: ReturnType<typeof draftInput> } | { type: "lock" };
type Output = { type: "render"; view: PluginView; id?: number } |
  { type: "toast" | "error"; message: string; id?: number } | { type: "close" };
type Owner = { session: PluginSession; open: (existing: boolean) => Promise<boolean>; stop: () => void };
const owners = new Map<string, Owner>();
const target = (label: string) => ({ kind: "WebviewWindow" as const, label });

export function ownsWindow(session: PluginSession) {
  return owners.get(session.pluginId)?.session === session;
}

export function focusPrivateWindow(pluginId: string) {
  const owner = owners.get(pluginId);
  return owner?.open(true).then(found => {
    if (!found) owner.stop();
    return found;
  });
}

export async function detachPrivate(session: PluginSession, bundle: PluginBundle, root: HTMLElement) {
  const { pluginId, commandId } = session;
  const channel = "beam://private-" + crypto.randomUUID();
  const label = "editor-" + pluginId;
  const listeners: UnlistenFn[] = [];
  const pending = new Map<number, number>();
  let ready = false;
  const send = (message: Output) => {
    if (ready) void emitTo(target(label), channel, message).catch(stop);
  };
  const ack = (id?: number) => {
    if (id === undefined) return;
    const remote = pending.get(id);
    pending.delete(id);
    return remote;
  };
  function release() {
    if (ownsWindow(session)) owners.delete(pluginId);
    for (const off of listeners) off();
  }
  function stop() {
    if (!ownsWindow(session)) return;
    release();
    session.terminate();
    send({ type: "close" });
  }
  const previous = session.bind({
    onLoading() {},
    onLoaded() {},
    onToast(message) { send({ type: "toast", message }); },
    onRender(view, id) { send({ type: "render", view, id: ack(id) }); },
    onError(message, fatal, id) {
      if (fatal) stop();
      else send({ type: "error", message, id: ack(id) });
    },
    onPop: stop,
  });
  const open = (existing: boolean) => commands.openPluginTab(pluginId, commandId, bundle.revision,
    JSON.stringify({ channel }), existing);
  owners.set(pluginId, { session, open, stop });
  try {
    await session.checkpoint({ type: "action", actionId: "session.suspend", payload: draftInput(root) });
    if (!session.currentView?.privateSession) throw new Error(t("This editor has changed."));
    listeners.push(await listen<Input>(channel, ({ payload }) => {
      if (!ownsWindow(session)) return;
      switch (payload.type) {
        case "ready":
          ready = true;
          if (session.currentView) send({ type: "render", view: session.currentView });
          break;
        case "event": {
          const id = session.dispatch(payload.event);
          if (id !== undefined) pending.set(id, payload.id);
          break;
        }
        case "leave":
          release();
          park(session, payload.draft);
          send({ type: "close" });
          break;
        case "lock":
          pending.clear();
          session.restartPrivate();
          break;
      }
    }, { target: target("main") }));
    listeners.push(await listen<PluginNotification>("beam://plugins-changed", ({ payload }) => {
      if (payload.id === pluginId) stop();
    }));
    await open(false);
    if (ownsWindow(session)) {
      const off = await listen(TauriEvent.WINDOW_DESTROYED, stop, { target: { kind: "Window", label } });
      if (ownsWindow(session)) listeners.push(off);
      else off();
    }
  } catch (error) {
    release();
    if (root.isConnected) {
      session.bind(previous);
      if (session.currentView) previous.onRender(session.currentView);
    } else session.terminate();
    throw error;
  }
}

function input(channel: string, message: Input) {
  return emitTo(target("main"), channel, message);
}

export function leavePrivateWindow({ channel }: PrivateWindow) {
  return input(channel, { type: "leave", draft: draftInput(document.querySelector(".ext-view")) });
}

// A view adapter only. Never start a second worker or export a snapshot.
export class WindowSession extends PluginSession {
  private sequence = 0;
  private off?: UnlistenFn;
  private closed = false;
  private connecting?: Promise<void>;
  constructor(private destination: PrivateWindow, callbacks: PluginSessionCallbacks) {
    super(destination.request.pluginId, destination.request.commandId, null, callbacks);
  }

  override refresh() { return this.connecting ??= this.connect(); }

  private async connect() {
    const { channel, request } = this.destination;
    try {
      const bundle = await commands.pluginLoadBundle(this.pluginId, this.commandId);
      if (!bundle.presentation || bundle.revision !== request.revision) throw new Error();
      if (this.closed) return;
      this.callbacks.onLoaded(bundle);
      let opening = true;
      this.off = await listen<Output>(channel, ({ payload }) => {
        if (this.closed) return;
        switch (payload.type) {
          case "render":
            this.callbacks.onRender(payload.view, payload.id);
            if (opening) {
              opening = false;
              void commands.finishPluginTab(request.token, null).catch(() => this.terminate());
            }
            break;
          case "error": this.callbacks.onError(payload.message, false, payload.id); break;
          case "toast": this.callbacks.onToast(payload.message); break;
          case "close": this.terminate(); break;
        }
      }, { target: target("editor-" + this.pluginId) });
      if (this.closed) return this.off();
      await input(channel, { type: "ready" });
    } catch {
      await commands.finishPluginTab(request.token, t("This editor has changed.")).catch(() => {});
    }
  }

  override dispatch(event: PluginEvent) {
    if (this.closed) return;
    const id = ++this.sequence;
    void input(this.destination.channel, { type: "event", event, id }).catch(() => this.terminate());
    return id;
  }

  lock() {
    void input(this.destination.channel, { type: "lock" }).catch(() => this.terminate());
  }

  override terminate() {
    if (this.closed) return;
    this.closed = true;
    this.off?.();
    void commands.closePluginWindow(false);
  }
}
