import { t } from "../i18n.ts";
import { hasImageExtension } from "../imageFiles";
import { Notice } from "../ui/feedback";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Component, createRef } from "react";
import { AI_CHAT_ID } from "../ai/access";
import { askShortcut } from "../ai/AskAIButton";
import { focusSideChat, SideChat } from "../ai/SideChat";
import { defaultSideWidth } from "../ai/sideWidth";
import { ImageTabs } from "./components/WorkspaceImage";
import { remapImage, sameImage, selectEditorTab, sidebarDrafts, type ImageFile } from "./editorTabs";
import { PanelLeft, Plus, Search, X } from "lucide-react";
import type { PluginView as View, SidebarEvent, TabMetadata } from "@beam/plugin-sdk";
import { commands, type LauncherShortcuts, type PluginBundle, type PluginNotification, type TabTransfer } from "../bindings";
import { errorMessage } from "../preferences-client";
import { matchesShortcut, formatShortcut } from "../shortcuts";
import { ignoreKey } from "../useLauncherFocus";
import { Button, ConfirmDialog } from "../ui/controls";
import { leavePrivateWindow } from "./privateWindow";
import PluginView from "./PluginView";
import { PluginRenderBoundary } from "./PluginRecovery";
import type { EditorPosition, EditorTab, TransferPayload } from "./editorTransfer";
import type { PluginSession } from "./runtime";
import type { ActivePluginTarget } from "./usePluginSession";
import { guardWorkspace, WorkspaceIndex } from "./workspace";
import { PluginSidebar, sidebarKey } from "./PluginSidebar";
import "./editorWindow.css";

interface Page {
  key: number;
  fallback: string;
  target: ActivePluginTarget;
  mount: EditorTab;
  meta?: TabMetadata;
  session?: PluginSession;
  preview?: boolean;
  kind?: View["kind"];
  placeholder?: string;
  stopped?: boolean;
  pending?: number;
}

interface SavedTab {
  documentId?: string;
  argument?: string;
  position?: EditorPosition;
  image?: ImageFile;
  active: boolean;
}

interface State {
  single?: ActivePluginTarget;
  tabs: Page[];
  active?: Page;
  opening?: Page;
  picker?: Page;
  error?: string;
  revision: number;
  closing: boolean;
  pinned: boolean;
  side: "new" | "open" | "collapsed";
  sideBusy: boolean;
  showSidebarOverlay: boolean;
  prompt?: { page: Page; decide: (choice: "save" | "discard" | "cancel") => void };
}

const label = (page: Page) => page.mount.image?.name || page.meta?.title.trim() || page.fallback;
const native = getCurrentWebviewWindow();
// Reserve 160px for the sidebar and 520px for the document beside the chat.
const compactEditor = window.matchMedia("(width < 680px)");
const compactChat = window.matchMedia(`(width < ${680 + defaultSideWidth}px)`);

export default class EditorWindow extends Component<{ launcherShortcuts: LauncherShortcuts }, State> {
  state: State = { tabs: [], revision: 0, closing: false, pinned: false, side: "new", sideBusy: false, showSidebarOverlay: false };
  private next = 0;
  private sidePanel = createRef<HTMLElement>();
  private finishSideChat = createRef<() => Promise<void> | undefined>();
  private overlayTimer?: number;
  private bundle?: PluginBundle;
  private listeners: Promise<() => void>[] = [];
  private closing = false;
  private switching = false;
  private unguard?: () => void;

  private layoutKey(workspace: string) {
    return "editor:" + JSON.stringify([this.bundle!.plugin_id, workspace]);
  }

  private prepareWorkspace = async () => {
    if (this.closing || this.state.opening || this.state.tabs.some(p => !p.session || p.stopped || p.pending !== undefined))
      throw Error(t("Wait for this document to finish opening."));
    this.switching = this.closing = true;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    this.setState({ closing: true });
    const { tabs, active } = this.state;
    const workspace = active?.meta?.workspace;
    if (!workspace) return;
    const saved = await Promise.all(tabs.map(async page => {
      const tab = await page.session!.prepareWorkspaceSwitch();
      if (!tab || tab.workspace !== workspace) throw Error(t("The editor is unavailable."));
      return {
        documentId: tab.resumeArgument ? undefined : tab.documentId,
        argument: tab.resumeArgument ?? (page.mount.image ? page.target.argument as string : undefined),
        position: page.mount.position, image: page.mount.image, active: page === active,
      } satisfies SavedTab;
    }));
    localStorage.setItem(this.layoutKey(workspace), JSON.stringify(saved));
  };

  private takeLayout(workspace: string): SavedTab[] {
    try {
      const key = this.layoutKey(workspace);
      const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
      localStorage.removeItem(key);
      if (Array.isArray(saved)) return saved;
    } catch { this.report(t("Could not restore the previous layout.")); }
    return [];
  }

  private finishWorkspace = (workspace: string) => {
    if (!this.switching) return;
    this.switching = this.closing = false;
    if (!workspace) {
      const previous = this.state.active?.meta?.workspace;
      this.setState({ closing: false });
      if (previous) localStorage.removeItem(this.layoutKey(previous));
      return;
    }
    if (workspace === "disconnect") { void commands.closePluginWindow(false); return; }
    const side = this.state.side;
    this.setState({ closing: false, tabs: [], active: undefined, picker: undefined, side: "new", sideBusy: false }, () => {
      const saved = this.takeLayout(workspace);
      const first = this.next + 1;
      for (const tab of saved.length ? saved : [{}]) this.add("tab", { ...tab, workspace });
      this.setState(state => ({ active: state.tabs.find(p => p.key === first + saved.findIndex(t => t.active)) ?? state.active, side }));
    });
  };

  componentDidMount() {
    window.addEventListener("keydown", this.keyDown, true);
    for (const query of [compactEditor, compactChat]) query.addEventListener("change", this.closeSidebarOverlay);
    this.listeners = [
      native.listen<boolean>("beam://editor-close", ({ payload }) => {
        void this.close(payload ? this.state.picker ?? this.state.active : undefined);
      }),
      listen<PluginNotification>("beam://plugins-changed", ({ payload }) => {
        if (payload.id === this.bundle?.plugin_id) this.setState(s => ({ revision: s.revision + 1 }));
      }),
      native.listen("beam://tab-ready", this.receive),
    ];
    void Promise.all(this.listeners).then(this.receive).catch(this.report);
  }

  componentWillUnmount() {
    this.unguard?.();
    window.clearTimeout(this.overlayTimer);
    window.removeEventListener("keydown", this.keyDown, true);
    for (const query of [compactEditor, compactChat]) query.removeEventListener("change", this.closeSidebarOverlay);
    for (const stop of this.listeners) void stop.then(unlisten => unlisten());
  }

  componentDidUpdate(_: unknown, previous: State) {
    const { active } = this.state;
    if (active && previous.active !== active) {
      document.getElementById("tab-" + active.key)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    const title = active?.meta?.panel ? active.target.title
      : active ? (active.meta?.dirty ? "• " : "") + label(active) + " — " + active.target.title : "";
    if (title && document.title !== title) {
      document.title = title;
      void native.setTitle(title).catch(this.report);
    }
  }

  private report = (reason: unknown) => this.setState({ error: errorMessage(reason) });

  // The native window starts at normal level and outlives individual tabs.
  private togglePin = () => {
    const pinned = !this.state.pinned;
    void commands.setEditorAlwaysOnTop(pinned).then(() => this.setState({ pinned }), this.report);
  };

  private receive = async () => {
    const request = await commands.takePluginTab();
    if (!request) return;
    try {
      if (this.closing) throw new Error(t("The window is closing."));
      const payload: TransferPayload & { channel?: string } = JSON.parse(request.payload);
      if (payload.channel || this.state.single) {
        const { single, tabs, opening } = this.state;
        if (!payload.channel || tabs.length || opening || (single && single.privateWindow?.channel !== payload.channel)) {
          throw new Error(t("This editor has changed."));
        }
        if (single) await commands.finishPluginTab(request.token, null);
        else this.setState({ single: {
          pluginId: request.pluginId, commandId: request.commandId, argument: null,
          title: document.title, icon: "", privateWindow: { channel: payload.channel, request },
        } });
        return;
      }
      const existing = this.find(payload.tab.documentId);
      if (!existing) return this.add("tab", { request, payload });
      if (payload.tab.dirty) throw Error(t("This document already has a tab. Your other draft is still in Beam."));
      if (existing.pending !== undefined || !existing.session || existing.stopped || existing.mount.revision !== request.revision)
        throw Error(t("This editor has changed."));
      if (payload.tab.panel) {
        if (!existing.meta?.panel) throw Error(t("Reopen the chat window to continue."));
        const { draft, submit, snapshot } = payload;
        const local = draft && existing.mount.chatDrafts?.get(draft.sessionId);
        if (local && (submit || JSON.stringify(local) !== JSON.stringify(draft?.content)))
          throw Error(t("This chat already has an unsent message in Beam AI. Finish it there first."));
        existing.mount.draft = submit ? undefined : draft;
        try {
          await existing.session.checkpoint({ type: "panel_open", snapshot });
        } catch (error) {
          existing.mount.draft = undefined;
          throw error;
        }
      }
      this.keep(existing);
      this.activate(existing);
      await commands.finishPluginTab(request.token, null);
      this.completeTransfer(existing.session, payload);
    } catch (reason) {
      await commands.finishPluginTab(request.token, errorMessage(reason)).catch(this.report);
    }
  };

  // The single-use native acknowledgement commits ownership before generation.
  private completeTransfer(session: PluginSession, payload: TransferPayload) {
    if (session.pluginId !== AI_CHAT_ID) return;
    const view = session.currentView;
    if (view?.kind !== "chat" || !view.sessions) return;
    const id = payload.draft?.sessionId ?? view.sessions.activeId;
    if (payload.undo?.length) session.restoreUndo(id, payload.undo);
    if (payload.submit && payload.draft) {
      const { text, ...context } = payload.draft.content;
      session.dispatch({ type: "chat_submit", value: text, context, sessionId: id });
    } else if (payload.undo?.length) this.forceUpdate();
  }

  private find(id?: string) {
    if (!id) return;
    const { opening, tabs } = this.state;
    if (opening?.mount.documentId === id) return opening;
    return tabs.find(page => page.meta?.documentId === id || (!page.meta && page.mount.documentId === id));
  }

  private nextUntitled() {
    const titles = new Set(this.state.tabs.map(label));
    let name = t("Untitled");
    for (let n = 2; titles.has(name); n++) name = t("Untitled ") + n;
    return name;
  }

  private activate(page: Page, leaveOverlay = false) {
    this.setState(s => ({
      tabs: s.closing ? s.tabs : selectEditorTab(s.tabs, page),
      active: page, opening: undefined, picker: undefined, error: undefined,
      showSidebarOverlay: leaveOverlay && s.showSidebarOverlay,
    }));
  }

  private keep(page: Page) {
    if (!page.preview) return;
    page.preview = false;
    this.forceUpdate();
  }

  private closeSidebarOverlay = () => {
    window.clearTimeout(this.overlayTimer);
    this.setState({ showSidebarOverlay: false });
  };

  private openSidebarDocument = (documentId: string, preview: boolean) => this.openFile({ documentId }, preview);
  private openImage = (image: ImageFile, preview: boolean) => {
    const files = this.state.active?.session?.sidebar?.workspaceFiles;
    if (files?.imageTabArgument && files.workspace === image.workspace)
      this.openFile({ image, argument: files.imageTabArgument }, preview);
  };

  private imageChanged = (image: ImageFile, next?: ImageFile) => {
    const { tabs, opening } = this.state;
    for (const page of opening ? [...tabs, opening] : tabs) {
      if (!sameImage(page.mount.image, image)) continue;
      page.mount.image = next ?? { ...image, removed: true };
      // A single trashed subtree can remove several open images at once.
      if ((!next || !hasImageExtension(next.name)) &&
          (page === opening || tabs.some(t => t !== page && !t.mount.image?.removed))) return this.remove(page);
      this.forceUpdate();
    }
  };

  private openFile(file: { documentId: string } | { image: ImageFile; argument: string }, preview: boolean) {
    if (this.closing || this.state.picker) return;
    window.clearTimeout(this.overlayTimer);
    // Keep the same row under the pointer for the second click in narrow windows.
    if (preview && this.state.showSidebarOverlay) {
      this.overlayTimer = window.setTimeout(this.closeSidebarOverlay, 450);
    }
    this.add("tab", { ...file, preview });
  }

  private focusEditor = () => this.state.active?.mount.focus?.();
  private chatToast = (message: string) => this.state.active?.mount.toast?.(message);
  private chatBusy = (sideBusy: boolean) => this.setState({ sideBusy });
  private openChat = () => {
    if (this.state.side === "open") focusSideChat(this.sidePanel.current);
    else this.setState({ side: "open", showSidebarOverlay: false });
  };
  private closeChat = () => this.setState({ side: "collapsed" }, this.focusEditor);

  private get compact() {
    return this.state.side === "open" ? compactChat.matches : compactEditor.matches;
  }

  private get sidebarKey() {
    const page = this.state.active;
    const model = page?.session?.sidebar;
    return page && !page.stopped && model ? sidebarKey(page.target.pluginId, model.id) : undefined;
  }

  private openDraft = (key: number) => {
    const page = this.state.tabs.find(page => page.key === key);
    if (page && !this.closing && !this.state.picker) this.activate(page);
  };

  private dispatchSidebar = (event: SidebarEvent, reply?: (error?: string) => void) => {
    if (event.type === "sidebar_select" || (event.type === "sidebar_action" && !reply)) this.closeSidebarOverlay();
    return this.state.active?.session?.dispatch(event, reply);
  };

  private toggleSidebar = () => {
    window.clearTimeout(this.overlayTimer);
    const key = this.sidebarKey;
    if (!key) return;
    if (this.compact) {
      this.setState(s => ({ showSidebarOverlay: !s.showSidebarOverlay }));
      return;
    }
    localStorage.setItem(key + ":collapsed", String(localStorage.getItem(key + ":collapsed") !== "true"));
    this.forceUpdate();
  };

  private add(kind: "tab" | "picker", { documentId, request, payload, argument, image, preview = false, workspace: restored, position }: {
    workspace?: string; position?: EditorPosition;
    documentId?: string; image?: ImageFile; request?: TabTransfer; payload?: TransferPayload; argument?: string; preview?: boolean;
  } = {}) {
    const bundle = this.bundle;
    if (!request && !bundle?.presentation) return;
    const { tabs, opening } = this.state;
    const open = image ? (opening && sameImage(opening.mount.image, image) ? opening :
      tabs.find(page => sameImage(page.mount.image, image))) : this.find(documentId);
    if (open) {
      if (!preview) this.keep(open);
      if (open === opening) return;
      return this.activate(open, preview);
    }
    const picker = kind === "picker";
    const commandId = request?.commandId ?? (picker || documentId
      ? bundle!.presentation!.openTabCommand : bundle!.presentation!.newTabCommand);
    const key = ++this.next;
    const pluginId = request?.pluginId ?? bundle!.plugin_id;
    const revision = request?.revision ?? bundle!.revision;
    const workspace = request ? payload?.tab.workspace : restored ?? this.state.active?.mount.index?.workspace;
    const index = workspace && !picker ? this.state.tabs.find(t => t.target.pluginId === pluginId &&
      t.mount.revision === revision && t.mount.index?.workspace === workspace)?.mount.index
      ?? new WorkspaceIndex(pluginId, revision, workspace) : undefined;
    if (!request && !picker && !documentId && argument === undefined) {
      argument = this.state.active?.meta?.newTabArgument;
    }
    const mount: EditorTab = {
      presentation: kind,
      revision, index, image,
      onFolderChange: change => {
        if (!mount.image) return;
        const updated = remapImage(mount.image, change);
        if (updated !== mount.image) this.imageChanged(mount.image, updated.removed ? undefined : updated);
      },
      documentId: documentId ?? payload?.tab.documentId,
      openDocuments: picker ? this.state.tabs.flatMap(t => t.meta?.documentId ? [t.meta.documentId] : []) : undefined,
      snapshot: payload?.snapshot,
      position: position ?? payload?.position,
      draft: payload?.submit ? undefined : payload?.draft,
      chatDrafts: payload?.tab.panel ? new Map() : undefined,
      keep: () => this.keep(page),
      onAction: (action, id) => {
        if (this.closing || (this.state.picker ?? this.state.active) !== page) return;
        if (action === "tabs.close") void this.close(page);
        else if (action === "tabs.create") this.add("tab", { argument: id });
        else if (id) this.add("tab", { documentId: id });
      },
      onReady: (session, view, loaded) => {
        const meta = view.tab;
        if (payload?.tab.panel && !meta?.panel) return this.fail(page, t("The command did not return a chat panel."));
        if (mount.image && (view.kind !== "detail" || meta?.workspace !== mount.image.workspace ||
            meta.documentId || meta.dirty)) return this.fail(page, t("Could not read image."));
        if (!picker && !meta) return this.fail(page, t("The editor did not return a document."));
        if (!page.session && mount.documentId && meta?.documentId !== mount.documentId) {
          return this.fail(page, t("The document changed while opening."));
        }
        if (index && (!loaded.permissions.includes("workspace:read") || meta?.workspace !== index.workspace)) {
          return this.fail(page, t("Reconnect your workspace folder."));
        }
        this.bundle = loaded;
        if (!this.unguard && loaded.multiple_workspaces && meta?.workspace) {
          this.unguard = guardWorkspace(pluginId, {
            prepare: this.prepareWorkspace, finish: this.finishWorkspace,
          });
          // A folder may have been activated while its editor was closed.
          const saved = this.takeLayout(meta.workspace);
          for (const tab of saved) {
            if (tab.documentId && tab.documentId === meta.documentId) continue;
            if (tab.argument && tab.argument === meta.resumeArgument) continue;
            this.add("tab", { ...tab, workspace: meta.workspace });
          }
          if (saved.length) this.activate(page);
        }
        page.target.title = loaded.name;
        page.target.icon = loaded.icon;
        page.session = session;
        if (page.meta?.title.trim() && !meta?.title.trim()) page.fallback = this.nextUntitled();
        page.meta = meta;
        page.kind = view.kind;
        page.placeholder = view.aiPlaceholder;
        if ((!meta?.documentId && !mount.image) || meta?.dirty || (view.kind === "form" && view.dirty)) page.preview = false;
        const token = page.pending;
        if (token !== undefined) {
          page.pending = undefined;
          void commands.finishPluginTab(token, null).then(
            () => { if (payload) this.completeTransfer(session, payload); },
            reason => { this.remove(page); this.report(reason); },
          );
        }
        if (page === this.state.opening) this.activate(page, true);
        else this.forceUpdate();
      },
      onFailure: message => this.fail(page, message),
    };
    const fallback = this.nextUntitled();
    const page: Page = {
      key, mount, fallback, preview, pending: request?.token, meta: payload?.tab,
      target: { pluginId, commandId, argument: argument || null,
        title: bundle?.name ?? t("Editor"), icon: bundle?.icon ?? "" },
    };
    if (picker) this.setState({ picker: page, opening: undefined });
    // Mount a preview offscreen first. Failed opens leave the current file and
    // the sidebar intact. A later selection supersedes a slow preview.
    else if (preview) this.setState({ opening: page, error: undefined });
    else this.activate(page);
  }

  private fail(page: Page, message: string) {
    if (page.stopped) return;
    page.stopped = true;
    page.preview = false;
    if (page.pending !== undefined) {
      void commands.finishPluginTab(page.pending, message).catch(() => {});
      page.pending = undefined;
      this.remove(page);
    } else if (!page.session) {
      this.remove(page);
      if (this.state.tabs.length === 1 && page.mount.index && !page.pending && (page.mount.documentId || page.target.argument))
        this.add("tab", { workspace: page.mount.index.workspace, argument: "" });
      this.report(message);
    } else {
      // Retain the rendered document for manual copy after a worker or grant change.
      this.forceUpdate();
    }
  }

  private remove(page: Page) {
    this.setState(s => {
      const tabs = s.tabs.filter(t => t !== page);
      const active = page === s.active ? tabs[Math.min(s.tabs.indexOf(page), tabs.length - 1)] : s.active;
      return { tabs, active, opening: s.opening === page ? undefined : s.opening,
        picker: s.picker === page ? undefined : s.picker };
    });
  }

  private async close(only?: Page) {
    if (this.closing) return;
    if (this.state.single?.privateWindow) {
      this.closing = true;
      try { await leavePrivateWindow(this.state.single.privateWindow); }
      catch { await commands.closePluginWindow(false); }
      return;
    }
    if (only && this.state.picker === only) return this.remove(only);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    this.closing = true;
    this.setState({ closing: true, picker: undefined, opening: undefined, error: undefined });
    try {
      const discards: PluginSession[] = [];
      const checks = new Map<PluginSession, () => void>();
      // Don't discard any tabs until the entire close has been approved.
      for (const page of only ? [only] : this.state.tabs) {
        if (page.pending !== undefined) throw new Error(t("Wait for this document to finish opening."));
        const session = page.session;
        if (!session) continue;
        if (!page.stopped) {
          const { tab, check } = await session.checkpoint(page.meta?.panel ? { type: "panel_close" } : undefined);
          page.meta = tab;
          checks.set(session, check);
          if (!tab?.dirty) continue;
        }
        this.activate(page);
        const choice = await new Promise<"cancel" | "save" | "discard">(decide => this.setState({ prompt: { page, decide } }));
        this.setState({ prompt: undefined });
        if (choice === "cancel") {
          await commands.closePluginWindow(true);
          return;
        }
        if (choice === "discard") discards.push(session);
        else {
          checks.get(session)?.();
          const { tab, check } = await session.checkpoint({ type: "tab_save" });
          if (!tab || tab.dirty) throw Error(t("Save did not finish. Review this document before closing."));
          checks.set(session, check);
        }
      }
      for (const check of checks.values()) check();
      await Promise.all(discards.map(session => session.discardRecovery()));
      if (!only || this.state.tabs.length === 1) {
        await this.finishSideChat.current?.();
        await commands.closePluginWindow(false);
      } else this.remove(only);
    } catch (reason) {
      this.report(reason);
      await commands.closePluginWindow(true);
    } finally {
      this.closing = false;
      this.setState({ closing: false });
    }
  }

  private keyDown = (event: KeyboardEvent) => {
    if (ignoreKey(event) || this.closing) return;
    if (event.target instanceof Element && event.target.closest("[role=alertdialog]")) return;
    if (this.state.single && matchesShortcut(event, "mod+KeyW")) {
      event.preventDefault();
      void this.close();
      return;
    }
    const { tabs, active, picker } = this.state;
    if (!active) return;
    const match = (keys: string) => matchesShortcut(event, keys);
    let run: () => void;
    if (active.meta?.panel && !match("mod+KeyW")) return;
    if (this.state.showSidebarOverlay && !picker && event.key === "Escape" &&
        !(event.target instanceof Element && event.target.closest("input, [role=menu], [role=dialog]"))) {
      event.preventDefault();
      event.stopPropagation();
      this.closeSidebarOverlay();
      return;
    }
    if (match(askShortcut) && !picker && this.bundle?.tools &&
        event.target instanceof Element && !event.target.closest(".ext-view, .ext-side-chat, [role=dialog], [role=menu]")) {
      run = this.state.side === "open" ? this.closeChat : this.openChat;
    } else if (match("mod+KeyW")) run = () => void this.close(picker ?? active);
    else if (match("mod+KeyB") && this.sidebarKey && !picker) run = this.toggleSidebar;
    else if (match("mod+KeyP")) run = () => { if (!picker) this.add("picker"); };
    else if (match("mod+KeyT") || match("mod+KeyN")) run = () => this.add("tab");
    else if (match("control+Tab") || match("control+shift+Tab")) {
      run = () => this.activate(tabs[(tabs.indexOf(active) + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length]);
    } else if (/^Digit[1-9]$/.test(event.code) && match("mod+" + event.code)) {
      const index = Number(event.code.slice(-1)) - 1;
      run = () => { if (tabs[index]) this.activate(tabs[index]); };
    } else return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) run();
  };

  private content(page: Page, active: boolean) {
    return <PluginView editorChat={{
      open: this.state.side === "open", busy: this.state.sideBusy, show: this.openChat, hide: this.closeChat,
    }}
      editorLock={active && page.mount.presentation === "tab" && (page.mount.index || (page.meta?.panel && page.target.pluginId === AI_CHAT_ID))
        ? { keepVisible: this.state.pinned, toggle: this.togglePin } : undefined}
      target={page.target} tab={page.mount} active={active} revision={this.state.revision}
      summonTick={0} launcherShortcuts={this.props.launcherShortcuts} onPop={() => void this.close(page)} />;
  }

  render() {
    if (this.state.single) return <main className="editor-window">
      <PluginView target={this.state.single} revision={0} summonTick={0}
        launcherShortcuts={this.props.launcherShortcuts} onPop={() => void this.close()} />
    </main>;
    const { tabs, active, opening, picker, prompt, closing, error, side } = this.state;
    const sidebarId = this.sidebarKey;
    const sidebarVisible = !!sidebarId && (this.compact ? this.state.showSidebarOverlay : localStorage.getItem(sidebarId + ":collapsed") !== "true");
    const imageTabs = active?.session?.sidebar?.workspaceFiles?.imageTabArgument
      ? { active: active.mount.image, document: this.openSidebarDocument, open: this.openImage, changed: this.imageChanged } : undefined;
    return <ImageTabs.Provider value={imageTabs}><main className="editor-window">
      {!active?.meta?.panel && <div className="editor-strip" inert={closing || !!picker}>
        {sidebarId && <button className="icon-button editor-sidebar-toggle" aria-label={t("Toggle sidebar")}
          title={t("Toggle sidebar") + " · " + formatShortcut("mod+KeyB")} aria-pressed={sidebarVisible}
          onClick={this.toggleSidebar}><PanelLeft size={16}/></button>}
        <div role="tablist" aria-label={t("Documents")} className="editor-tabs">
          {tabs.map((page, index) => <div key={page.key} className="editor-tab" data-active={active === page || undefined}
            data-preview={page.preview || undefined}>
            <button role="tab" id={"tab-" + page.key} aria-selected={page === active} aria-controls={"page-" + page.key}
              title={page.preview ? t("{0} · Double-click to keep open", label(page)) : label(page)}
              tabIndex={active === page ? 0 : -1} onClick={() => this.activate(page)}
              onDoubleClick={() => this.keep(page)}
              onKeyDown={event => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const next = tabs[(index + (event.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length];
                this.activate(next);
                requestAnimationFrame(() => document.getElementById("tab-" + next.key)?.focus());
              }}>
              <span>{label(page)}</span>
              {page.meta?.dirty && <i aria-label={t("Unsaved changes")} role="img" />}
            </button>
            <button className="icon-button" aria-label={t("Close ") + label(page)} onClick={() => void this.close(page)}><X size={14}/></button>
          </div>)}
        </div>
        <button className="icon-button" aria-label={t("New tab")} title={t("New tab · ") + formatShortcut("mod+KeyT")}
          onClick={() => this.add("tab")}><Plus size={17}/></button>
        <button className="icon-button" aria-label={t("Open document")} title={t("Open document") + " · " + formatShortcut("mod+KeyP")}
          onClick={() => this.add("picker")}><Search size={16}/></button>
      </div>}
      {error && <Notice>{error}<button onClick={() => this.setState({error: undefined})}>{t("Dismiss")}</button></Notice>}
      <div className="editor-workspace" data-sidebar-overlay={this.compact || undefined} data-chat={side === "open" || undefined}>
        {sidebarId && active?.session?.sidebar && <PluginSidebar key={sidebarId} storageKey={sidebarId}
          model={active.session.sidebar} bundle={this.bundle} visible={sidebarVisible}
          drafts={sidebarDrafts(tabs, active)} openDraft={this.openDraft}
          dirty={new Set(tabs.flatMap(p => p.meta?.dirty && p.meta.documentId ? [p.meta.documentId] : []))}
          disabled={closing || !!picker} dispatch={this.dispatchSidebar} openDocument={this.openSidebarDocument} />}
        <div className="editor-content" inert={closing || !!picker}>
          {(opening ? [...tabs, opening] : tabs).map(page => <section key={page.key} role={page.meta?.panel ? "region" : "tabpanel"} id={"page-" + page.key}
            aria-label={page.meta?.panel ? label(page) : undefined} aria-labelledby={page.meta?.panel ? undefined : "tab-" + page.key}
            onPointerDownCapture={this.state.showSidebarOverlay ? this.closeSidebarOverlay : undefined}
            className="editor-page" hidden={page !== active}>
            {this.content(page, page === active && !picker && !closing)}
          </section>)}
          {side !== "new" && this.bundle?.tools && <PluginRenderBoundary fallback={
            <aside className="ext-side-chat" data-open={side === "open" || undefined}>
              <Notice>{t("The plugin could not display this view.")}
                <button onClick={() => this.setState({ side: "new", sideBusy: false }, this.focusEditor)}>{t("Dismiss")}</button>
              </Notice>
            </aside>
          }>
            <SideChat pluginId={this.bundle.plugin_id} name={this.bundle.name} kind={active?.kind ?? "detail"}
              placeholder={active?.placeholder} open={side === "open"} active
              panel={this.sidePanel} finishRef={this.finishSideChat} actionsShortcut={this.props.launcherShortcuts.actions}
              onTransferred={this.closeChat} onClose={this.closeChat} focusPlugin={this.focusEditor}
              onBusy={this.chatBusy} onToast={this.chatToast} />
          </PluginRenderBoundary>}
        </div>
      </div>
      {picker && <div className="editor-shade" onMouseDown={e => { if (e.target === e.currentTarget) this.remove(picker); }}>
        <section role="dialog" aria-modal aria-label={t("Open document")} className="editor-picker">
          {this.content(picker, true)}
        </section>
      </div>}
      {prompt && <ConfirmDialog title={t("Close “") + label(prompt.page) + "”?"}
        description={prompt.page.stopped ? t("The editor stopped. Cancel to copy your work, or discard this tab.") : t("Save your changes before closing?")}
        confirmLabel={prompt.page.stopped ? t("Discard") : t("Save")} neutral={!prompt.page.stopped}
        onCancel={() => prompt.decide("cancel")} onConfirm={() => prompt.decide(prompt.page.stopped ? "discard" : "save")}>
        {!prompt.page.stopped && <Button variant="ghost" onClick={() => prompt.decide("discard")}>{t("Discard")}</Button>}
      </ConfirmDialog>}
    </main></ImageTabs.Provider>;
  }
}
