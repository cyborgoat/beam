import { PluginRecovery, PluginRenderBoundary, WindowLock } from "./PluginRecovery";
import { AI_CHAT_ID, openAgentDestination } from "../ai/access";
import { watchChanges, type DataChange } from "../ai/dataChanges";
import { SideChat } from "../ai/SideChat";
import { AskAIButton, askShortcut } from "../ai/AskAIButton";
import { ChatTools } from "../ai/ChatTools";
import { listen } from "@tauri-apps/api/event";
import { shortcuts, type ActionItem, type FilterOption, type ListItem } from "@beam/plugin-sdk";
import { ExternalLink, Check, History as HistoryIcon, MessageSquareText, ChevronDown, ChevronLeft, ChevronUp, Ellipsis, ListFilter, LoaderCircle, Settings, X } from "lucide-react";
import { Fragment, lazy, Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LauncherLock } from "../useLauncherLock";
import { PendingOpen } from "../launcherActivation";
import { useWidgetActions } from "../widgets/useWidgetActions";
import { ignoreKey, useFocusRecovery, type LauncherKey } from "../useLauncherFocus";
import type { Drafts } from "../ai/chatDraft";
import { backStep, moveSelection, ownsEscape } from "./navigation";
import { ActionPanel, type ActionPanelEntry } from "../ActionPanel";
import { commands, type LauncherShortcuts } from "../bindings";
import { PluginIcon, resolveIconGlyph } from "../PluginIcon";
import { errorMessage } from "../preferences-client";
import { actionKeys, canRunActionShortcut, formatShortcut, isEmptyBackspace, matchesShortcut } from "../shortcuts";
import { Button, ConfirmDialog, Select } from "../ui/controls";
import { boundAction, hasSelectableRows, primaryAction, resolveActions, toPanelEntry, type ViewAction } from "./actions";
import { InlineAction } from "./components/InlineAction";
import { ListBody } from "./views/ListView";
import { beamChatActions, History, type ChatMenu } from "./views/ChatSessions";
import { resolveBatchActions, selectRows, type RowModifiers, type RowSelection } from "./batchSelection";
import { calendarRows } from "./views/calendarRows";
import { FormBody } from "./views/FormView";
import { DetailBody } from "./views/DetailView";
import { Status, ViewTools, type Dispatch } from "./components/ViewTools";
import { useTablePage } from "./views/useTablePage";
import { splitControls } from "./transformControls";
import "./views.css";
import "./compact.css";
import { capturePosition, restorePosition, useDetach, type EditorTab } from "./editorTransfer";
import { usePluginHeight } from "./usePluginHeight";
import { usePluginSession, type ActivePluginTarget } from "./usePluginSession";


const ChatBody = lazy(() => import("./views/ChatView"));
const TransformBody = lazy(() => import("./views/TransformView"));
const TableBody = lazy(() => import("./views/TableView"));
const GridBody = lazy(() => import("./views/GridView"));
const CalendarBody = lazy(() => import("./views/CalendarView"));

type Props = {
  onSideChat?: (open: boolean) => void;
  guardHandoff?: React.Ref<(open: () => void) => void>;
  composerRef?: (node: HTMLFormElement | null) => void;
  tab?: EditorTab;
  active?: boolean;
  target: ActivePluginTarget;
  revision: number;
  summonTick: number;
  launcherShortcuts: LauncherShortcuts;
  onPop: () => void;
  onTransferred?: () => void;
  windowLock?: LauncherLock;
  hidden?: boolean;
};

export default function PluginView(props: Props) {
  const [retry, setRetry] = useState(0);
  const [expired, setExpired] = useState(0);
  const lockSession = useCallback(() => setExpired(value => value + 1), []);
  // Keep only the destination after a private session ends. Never replay its argument.
  if (expired && props.hidden) return null;
  const target = expired ? { ...props.target, argument: null } : props.target;
  return (
    <PluginRenderBoundary key={`${props.target.pluginId}/${props.target.commandId}:${retry}:${expired}`}
      fallback={(
        <PluginRecovery target={props.target} message="The plugin could not display this view."
          back={props.onPop} windowLock={props.windowLock} retry={() => setRetry(attempt => attempt + 1)} />
      )}>
      <PluginContent {...props} target={target} onLock={lockSession} />
    </PluginRenderBoundary>
  );
}

function PluginContent({ onSideChat, guardHandoff, composerRef, tab, active = true, target, revision, summonTick, launcherShortcuts,
  onPop, onTransferred, windowLock, hidden, onLock }: Props & { onLock: () => void }) {
  const [side, setSide] = useState<"new" | "open" | "collapsed">("new");
  const [drafts] = useState<Drafts>(() => tab?.chatDrafts ?? new Map());
  const [sideBusy, setSideBusy] = useState(false);
  const sidePanel = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [toast, setToast] = useState("");
  const [selection, setSelection] = useState<{ id: string; index: number; returning?: boolean } | null>(null);
  const [multi, setMulti] = useState<RowSelection>();
  const [actionMenu, setActionMenu] = useState<ChatMenu>(null);
  const actionsOpen = actionMenu === "actions";
  const [filterId, setFilterId] = useState<string>();
  const [filterQuery, setFilterQuery] = useState("");
  const [filterActiveIndex, setFilterActiveIndex] = useState(0);
  const [urlDrafts, setUrlDrafts] = useState<Record<string, string>>({});
  const [confirmation, setConfirmation] = useState<(ViewAction & { generation: number; leaving?: boolean }) | null>(null);
  const [pendingOpen] = useState(() => new PendingOpen<number>());
  const [searchEdit, setSearchEdit] = useState<{ eventId: number; value: string; choice?: string }>();
  const contentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const firstFormInputRef = useRef<HTMLInputElement>(null);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const showToast = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(""), 1800);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimerRef.current), []);

  const { sessionRef, view, bundle, stopped, error, setError, generation, acknowledgedEvent, toolRun } =
    usePluginSession(target, revision, onPop, showToast, tab, onLock, hidden);

  const formDirty = useCallback(() => view?.kind === "form" &&
    (view.dirty || !!contentRef.current?.querySelector(".ext-form[data-edited]")), [view]);

  function hasUnsavedWork(transferred = false) {
    return sideBusy || (!transferred && sidePanel.current?.querySelector(".ext-prompt[data-dirty], .ext-prompt[data-reading]")) ||
      view?.tab?.dirty || formDirty() ||
      (view?.kind === "chat" && (view.stopAction || view.sessions?.items.some(item => item.busy) || drafts.size > 0 ||
        contentRef.current?.querySelector(".ext-prompt[data-dirty], .ext-prompt[data-reading]")));
  }

  const [pendingHandoff, setPendingHandoff] = useState<() => void>();

  const panel = view?.kind === "chat" && !!view.tab?.panel;
  const setupRequired = view?.kind === "chat" && view.setupRequired;
  const inlineChat = panel && !tab && !setupRequired;
  const showPopOut = !!(!tab && bundle?.presentation && view?.tab && !setupRequired);
  const popOutLabel = panel ? "Open in Separate Window" : "Pop Out";
  const detachable = showPopOut && !(panel && view.stopAction);
  function finishTransfer() {
    if (inlineChat && target.pluginId === AI_CHAT_ID && view.sessions) {
      drafts.delete(view.sessions.activeId);
      if (drafts.size || view.sessions.items.some(item => item.busy)) {
        sessionRef.current?.dispatch({ type: "action", actionId: "transferred" });
        return;
      }
    }
    (onTransferred ?? onPop)();
  }
  const { detach, moving, lastField } = useDetach(detachable, panel, bundle, sessionRef, contentRef, finishTransfer, setError, drafts);
  useLayoutEffect(() => {
    if (tab && stopped) tab.onFailure(error);
    else if (tab && view && bundle && sessionRef.current) tab.onReady(sessionRef.current, view.tab, bundle);
  }, [tab, stopped, error, view, bundle, sessionRef]);
  // An Open card in another window can replace the mounted launcher worker.
  useImperativeHandle(guardHandoff, () => (open) => {
    if (moving) return;
    if (!hasUnsavedWork()) return open();
    setConfirmation(null);
    setPendingHandoff(() => open);
  });

  const dispatch = useCallback<Dispatch>(event => sessionRef.current?.dispatch(event), [sessionRef]);
  const thumbnail = useCallback((fileId: string) => sessionRef.current?.thumbnail(fileId), [sessionRef]);
  const openLink = bundle?.permissions.includes("open_url")
    ? (url: string) => void sessionRef.current?.openLink(url).catch(reason => setError(errorMessage(reason)))
    : undefined;
  const table = useTablePage(view?.kind === "table" ? view : undefined);
  const searchable = view?.kind === "list" || view?.kind === "grid" ? view : undefined;
  const chat = view?.kind === "chat";
  const transform = view?.kind === "transform";
  const paired = transform ? splitControls(view) : undefined;
  const canAsk = !!(view && bundle?.tools && target.pluginId !== AI_CHAT_ID && tab?.presentation !== "picker");
  const sideOpen = canAsk && side === "open";
  const { height, grip, style } = usePluginHeight(contentRef, target.pluginId, tab ? undefined : view?.preferredHeight, sideOpen && !tab);
  useLayoutEffect(() => {
    if (!sideOpen || !onSideChat) return;
    onSideChat(true);
    return () => onSideChat(false);
  }, [sideOpen, onSideChat]);
  const hasEditor = view?.kind === "form" || chat || transform;
  const list = view?.kind === "list" ? view : undefined;
  const mainFilter = view?.kind === "calendar" ? view.filter : list?.filter;
  const filters = list?.controls?.flatMap(c => c.kind === "filter" ? [c.filter] : []);
  const activeFilter = mainFilter?.id === filterId ? mainFilter : filters?.find(f => f.id === filterId);
  const filterOpen = !!activeFilter;
  const pendingConfirmation = view && confirmation?.generation === generation ? confirmation : null;
  const pendingSearch = searchEdit && searchEdit.eventId > acknowledgedEvent ? searchEdit.value : undefined;
  const searchValue = searchable ? pendingSearch ?? searchable.searchValue ?? "" : "";

  useEffect(() => {
    setActionMenu(null);
    setFilterId(undefined);
    setConfirmation(null);
    setMulti(undefined);
    setUrlDrafts({});
    setSearchEdit(undefined);
  }, [generation, view?.navigationKey]);

  useEffect(() => {
    setMulti(undefined);
    if (!searchable) {
      setSearchEdit(undefined);
      setSelection(current => current && { ...current, returning: true });
    }
  }, [view?.kind]);

  function changeSearch(value: string) {
    setMulti(undefined);
    trackListChange(sessionRef.current?.dispatch({ type: "search_change", value }), value);
  }

  // A selector or an inline action can change the results just like a query edit.
  function trackListChange(eventId: number | undefined, value = searchValue) {
    pendingOpen.cancel();
    if (eventId !== undefined) setSearchEdit({ eventId, value });
  }

  const focusTarget = useCallback(() =>
    searchInputRef.current ?? contentRef.current?.querySelector<HTMLElement>("[data-field-focus] button, input[data-field-focus]") ??
      firstFormInputRef.current ?? contentRef.current?.querySelector("textarea") ?? contentRef.current, []);

  const toggleSide = useCallback(() => {
    if (sideOpen) {
      setSide("collapsed");
      const field = returnFocus.current;
      (field?.isConnected ? field : focusTarget())?.focus({ preventScroll: true });
    } else {
      const field = document.activeElement;
      returnFocus.current = field instanceof HTMLElement && contentRef.current?.contains(field)
        && !field.closest("button, .action-panel") ? field : focusTarget();
      setFilterId(undefined);
      setActionMenu(null);
      setSide("open");
    }
  }, [sideOpen, focusTarget]);

  const formLayout = view?.kind === "form" ? view.layout : undefined;
  const hasPairedControls = !!paired;
  const previousSummon = useRef(summonTick);
  // The active layer owns focus. Do not refocus the editor on every worker render.
  const restoreWidgetFocus = useRef(false);
  const overlay = pendingConfirmation || pendingHandoff ? "confirmation" : actionMenu ?? (filterOpen ? "filter" : null);
  useLayoutEffect(() => {
    const resuming = previousSummon.current !== summonTick;
    previousSummon.current = summonTick;
    if (!active || moving) return;
    if (!overlay && document.activeElement?.closest(".ext-side-chat")) return;
    // A shortcut can bring the same WebView back with its selection intact.
    // Only recover a field if the platform dropped DOM focus during the switch.
    if (resuming && !tab) {
      if (document.activeElement !== document.body) return;
      if (!overlay && lastField.current instanceof HTMLElement && lastField.current.isConnected) {
        lastField.current.focus({ preventScroll: true });
        return;
      }
    }
    if (tab?.position && view?.kind === "form" && view.editor && contentRef.current && !overlay) {
      restorePosition(contentRef.current, tab.position);
      tab.position = undefined;
      return;
    }
    if (!overlay && restoreWidgetFocus.current) {
      restoreWidgetFocus.current = false;
      if (lastField.current instanceof HTMLElement && lastField.current.isConnected) {
        lastField.current.focus({ preventScroll: true });
        return;
      }
    }
    if (overlay === "filter") filterInputRef.current?.focus();
    else if (!overlay) focusTarget()?.focus({ preventScroll: true });
  }, [active, moving, tab, view?.kind, view?.navigationKey, formLayout, hasPairedControls, summonTick, lastField, focusTarget, overlay, filterId]);
  useFocusRecovery(
    active && !moving && (overlay === "filter" || !overlay),
    () => overlay === "filter" ? filterInputRef.current : focusTarget(),
    overlay === "filter" ? handleFilterKeyDown : handleKeyDown,
    view?.kind === "form" ? "escape" : "all",
  );

  useLayoutEffect(() => {
    if (!active) {
      setActionMenu(null);
      setFilterId(undefined);
      setConfirmation(null);
      pendingOpen.cancel();
    }
  }, [active, pendingOpen]);

  // Close filter popover on outside click.
  useEffect(() => {
    if (!filterOpen) return;
    function onPointerDown(event: MouseEvent) {
      const targetNode = event.target as Node | null;
      if (
        filterPopoverRef.current &&
        targetNode &&
        !filterPopoverRef.current.contains(targetNode) &&
        !filterTriggerRef.current?.contains(targetNode)
      ) {
        setFilterId(undefined);
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [filterOpen]);

  const flatListItems: ListItem[] = useMemo(() => {
    if (view?.kind === "table") return table.rows;
    if (view?.kind === "calendar") return calendarRows(view);
    if (!searchable) return [];
    return searchable.sections.flatMap((section) => section.items);
  }, [view, searchable, table.rows]);

  // On return a split view may already be previewing a newly created or moved item.
  const [history] = useState(() => new Map<string, { id?: string; scroll: number }>());
  const screen = view?.navigationKey;
  const composed = (view?.kind === "form" || view?.kind === "detail") && view.composition;
  const ownTitle = composed && composed.kind !== "grouped";
  const previousScreen = useRef<string>(undefined);
  const returning = screen !== undefined && previousScreen.current !== screen;
  const pendingChange = useRef<{ eventId: number; ids: Set<string>; anchor?: string; offset: number;
    documents: DataChange["documents"]; changeType?: DataChange["changeType"] } | null>(null);
  const previewSelection = !selection || selection.returning ? list?.preview?.itemId : undefined;
  const selectionId = returning ? history.get(screen)?.id ?? previewSelection : previewSelection ?? selection?.id;
  const change = pendingChange.current;
  const movedId = change && change.eventId <= acknowledgedEvent && selectionId && Object.hasOwn(change.documents, selectionId)
    ? change.documents[selectionId] : selectionId;
  const foundIndex = flatListItems.findIndex((item) => item.id === movedId);
  const selectedIndex = foundIndex >= 0 ? foundIndex :
    Math.min(returning ? 0 : selection?.index ?? 0, flatListItems.length - 1);
  const selectedItem = flatListItems[selectedIndex];
  const batchActions = tab?.presentation !== "picker" && (view?.kind === "list" || view?.kind === "calendar")
    ? view.batchActions : undefined;
  const selectedIds = batchActions?.length && pendingSearch === undefined ? multi?.ids : undefined;
  const reviewIds = useMemo(() => pendingConfirmation?.itemIds && new Set(pendingConfirmation.itemIds), [pendingConfirmation]);
  const batch = useMemo(() => selectedIds && batchActions
    ? resolveBatchActions(batchActions, flatListItems, selectedIds) : undefined, [batchActions, flatListItems, selectedIds]);
  const previewId = view?.kind === "list" && view.split ? selectedItem?.id : undefined;
  const trackSelection = list ? list.trackSelection : view && hasSelectableRows(view);
  const trackedId = trackSelection ? selectedItem?.id : previewId;
  useEffect(() => {
    if (!trackedId) return;
    const select = () => sessionRef.current?.dispatch({ type: "selection_change", itemId: trackedId });
    // A sensitive preview needs to clear reveals even on a quick round trip between rows.
    if (list?.sensitiveSession) {
      select();
      return;
    }
    const timer = setTimeout(select, 60);
    return () => clearTimeout(timer);
  }, [trackedId, generation, screen, list?.sensitiveSession]);

  const [changedIds, setChangedIds] = useState<Set<string>>();
  const preserveScroll = useRef(false);
  useEffect(() => {
    if (!changedIds) return;
    const timer = window.setTimeout(() => setChangedIds(undefined), 1800);
    return () => clearTimeout(timer);
  }, [changedIds]);

  useEffect(() => {
    pendingChange.current = null;
    if (!bundle?.tools && !bundle?.has_widgets) return;
    return watchChanges(target.pluginId, payload => {
      const { documents, affectedIds, changeType } = payload;
      setMulti(undefined);
      setConfirmation(current => current?.itemIds ? null : current);
      const eventId = dispatch({ type: "agent_data_change", documents, affectedIds, changeType });
      if (eventId === undefined) return;
      const pane = contentRef.current?.querySelector<HTMLElement>(".ext-scroll");
      const top = pane?.getBoundingClientRect().top ?? 0;
      const first = pane && Array.from(pane.querySelectorAll<HTMLElement>("[data-list-id]"))
        .find(row => row.getBoundingClientRect().bottom > top);
      const prior = pendingChange.current;
      pendingChange.current = {
        eventId, ids: new Set([...(prior?.ids ?? []), ...(affectedIds ?? [])]), changeType,
        documents: { ...prior?.documents, ...documents },
        anchor: first?.dataset.listId, offset: (first?.getBoundingClientRect().top ?? top) - top,
      };
    });
  }, [bundle?.tools, bundle?.has_widgets, target.pluginId, dispatch]);

  useEffect(() => {
    if (!bundle?.permissions.includes("notes:folder")) return;
    let timer: ReturnType<typeof setTimeout>;
    const stop = listen("beam://notes-changed", () => {
      clearTimeout(timer);
      timer = setTimeout(() => sessionRef.current?.dispatch({type:"notes_change"}), 250);
    });
    return () => { clearTimeout(timer); void stop.then(remove => remove()); };
  }, [bundle]);

  useLayoutEffect(() => {
    const change = pendingChange.current;
    if (!change || change.eventId > acknowledgedEvent) return;
    pendingChange.current = null;
    const pane = contentRef.current?.querySelector<HTMLElement>(".ext-scroll");
    if (!pane || (!list && view?.kind !== "calendar")) return;
    preserveScroll.current = true;
    const bounds = pane.getBoundingClientRect();
    const rows = Array.from(pane.querySelectorAll<HTMLElement>("[data-list-id]"));
    const mapped = (id?: string) => id && Object.hasOwn(change.documents, id) ? change.documents[id] : id;
    const anchor = rows.find(row => row.dataset.listId === mapped(change.anchor));
    // Keeping the old first row pinned can hide a newly inserted row just above it.
    const created = change.changeType === "create" && rows.find(row => change.ids.has(row.dataset.listId!));
    if (created) created.scrollIntoView({ block: "nearest" });
    else if (anchor) pane.scrollTop += anchor.getBoundingClientRect().top - bounds.top - change.offset;
    const visible = rows.filter(row => {
      if (!change.ids.has(row.dataset.listId!)) return false;
      const rect = row.getBoundingClientRect();
      return rect.bottom > bounds.top && rect.top < bounds.bottom;
    });
    setChangedIds(prev => new Set([...prev ?? [], ...change.ids]));
    if (change.changeType === "delete") showToast("Item removed");
    else if (visible.length < change.ids.size) showToast(created ? "More items added outside this view" :
      change.changeType === "create" ? "Added outside this view" : "Updated outside this view");
    else if (!change.ids.size) showToast("Changes applied");
  }, [acknowledgedEvent]);

  useEffect(() => {
    if (!selectedItem) return;
    setSelection((current) => current?.id === selectedItem.id && current.index === selectedIndex && !current.returning
      ? current : { id: selectedItem.id, index: selectedIndex });
  }, [selectedIndex, selectedItem?.id]);
  useEffect(() => {
    if (preserveScroll.current || (returning && history.has(screen))) return;
    contentRef.current?.querySelector(`#beam-ext-option-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, selectedItem?.id, height, screen]);
  useEffect(() => { preserveScroll.current = false; }, [acknowledgedEvent]);

  useLayoutEffect(() => {
    previousScreen.current = screen;
    if (screen === undefined) return;
    const scroll = history.get(screen)?.scroll;
    const pane = contentRef.current?.querySelector<HTMLElement>(".ext-scroll");
    if (pane && scroll !== undefined) pane.scrollTop = scroll;
  }, [screen, history]);

  useEffect(() => { history.clear(); }, [generation, history]);
  useEffect(() => {
    if (screen === undefined) return;
    history.set(screen, { id: selectedItem?.id, scroll: history.get(screen)?.scroll ?? 0 });
    if (history.size > 64) history.delete(history.keys().next().value!);
  }, [screen, selectedItem?.id, history]);

  function selectItem(id: string, keys?: RowModifiers) {
    if (batchActions?.length && pendingSearch === undefined && selectedItem && keys && (keys.metaKey || keys.ctrlKey || keys.shiftKey)) {
      const next = selectRows(flatListItems, selectedItem.id, multi, id, keys);
      setMulti(next.ids.size > 1 ? next : undefined);
      if (!next.ids.has(id)) id = next.anchor;
    } else setMulti(undefined);
    const index = flatListItems.findIndex((item) => item.id === id);
    if (index < 0) return;
    pendingOpen.cancel();
    if (pendingSearch !== undefined && searchEdit) setSearchEdit({ ...searchEdit, choice: id });
    setSelection({ id, index });
    (searchInputRef.current ?? contentRef.current)?.focus({ preventScroll: true });
  }

  const sampler = view?.kind === "form" && !tab
    ? view.fields.flatMap(field => field.kind === "text" && field.pickColor ? [field.pickColor] : [])[0] : undefined;
  const sampling = useRef(false);
  const sampledOnLaunch = useRef(false);
  const sample = useCallback(async (actionId: string) => {
    const session = sessionRef.current;
    if (sampling.current || !session) return;
    sampling.current = true;
    try {
      const color = await commands.pluginPickColor();
      if (session === sessionRef.current && color) session.dispatch({ type: "action", actionId, payload: color });
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      sampling.current = false;
    }
  }, [sessionRef, setError]);
  useEffect(() => {
    if (!view || sampledOnLaunch.current) return;
    sampledOnLaunch.current = true;
    if (sampler?.launchCommand === target.commandId) void sample(sampler.id);
  }, [view, sampler, sample, target.commandId]);

  const runAction = useCallback(({ action, itemId, itemIds }: ViewAction, confirmed?: true) => {
    if (action.id === sampler?.id) return void sample(action.id);
    if (target.pluginId === AI_CHAT_ID && action.id.startsWith("agent.open.") && action.payload) {
      void openAgentDestination(action.payload)
        .catch(reason => setError(errorMessage(reason)));
      return;
    }
    if (view?.kind === "form" && (action.id === view.submitActionId || action.id === view.footerActionIds?.[0])) {
      // Footer actions and keyboard shortcuts bypass the browser's submit validation.
      const incomplete = contentRef.current?.querySelector<HTMLInputElement>('.ext-form input[type="datetime-local"]:invalid');
      if (incomplete) {
        incomplete.reportValidity();
        return;
      }
    }
    if (view?.kind === "form" && action.id === view.submitActionId) {
      const inputs = contentRef.current?.querySelectorAll<HTMLInputElement>(".ext-form input[data-masked-field]");
      const maskedValues = inputs?.length
        ? Object.fromEntries(Array.from(inputs, input => [input.dataset.maskedField!, input.value]))
        : undefined;
      sessionRef.current?.dispatch({ type: "form_submit", actionId: action.id, confirmed, maskedValues });
      return;
    }
    if (itemIds) setMulti(undefined);
    const eventId = sessionRef.current?.dispatch({ type: "action", actionId: action.id, itemId, itemIds, payload: action.payload, confirmed });
    if (searchable?.controls?.some(c => c.kind === "action" && c.action.id === action.id)) {
      trackListChange(eventId);
    }
  }, [sampler, sample, sessionRef, view, searchValue, searchable, target.pluginId, setError]);

  const dispatchAction = useCallback((action: ActionItem, itemId?: string) => {
    if (!view) return;
    pendingOpen.cancel();
    setActionMenu(null);
    const entry = batch?.find(candidate => candidate.action === action) ?? { action, itemId };
    if (action.confirmation) {
      setConfirmation({ ...entry, generation });
      return;
    }
    runAction(entry);
    searchInputRef.current?.focus({ preventScroll: true });
  }, [batch, generation, pendingOpen, runAction, view]);

  const filterGroupsFiltered = useMemo(() => {
    if (!activeFilter) return [];
    const q = filterQuery.trim().toLowerCase();
    return activeFilter.groups
      .map((group) => ({
        ...group,
        options: q
          ? group.options.filter((opt) => opt.label.toLowerCase().includes(q))
          : group.options,
      }))
      .filter((group) => group.options.length > 0);
  }, [activeFilter, filterQuery]);

  const flatFilterOptions: FilterOption[] = useMemo(
    () => filterGroupsFiltered.flatMap((group) => group.options),
    [filterGroupsFiltered],
  );

  const safeFilterIndex = flatFilterOptions.length
    ? Math.min(filterActiveIndex, flatFilterOptions.length - 1)
    : 0;

  useLayoutEffect(() => {
    filterPopoverRef.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [safeFilterIndex, filterId, filterQuery]);

  const activePrimaryAction = batch ? batch.find(entry => entry.action.style !== "destructive") :
    view ? primaryAction(view, selectedItem) : undefined;
  const availableActions = useMemo(() => batch ?? (view ? resolveActions(view, selectedItem) : []), [batch, view, selectedItem]);

  const [footerAction, iconAction] = view?.kind === "form"
    ? view.footerActionIds?.map(id => view.actions?.find(action => action.id === id)) ?? [] : [];
  const footerKeys = footerAction && actionKeys(footerAction);
  const FooterIcon = footerAction?.icon && resolveIconGlyph(footerAction.icon);

  function activatePrimary() {
    if (!batch && searchable && pendingSearch !== undefined && searchEdit) {
      pendingOpen.queue(searchEdit.eventId, searchEdit.choice ?? null);
    } else if (activePrimaryAction) {
      dispatchAction(activePrimaryAction.action, activePrimaryAction.itemId);
    }
  }

  useLayoutEffect(() => {
    pendingOpen.cancel();
    const cancel = () => pendingOpen.cancel();
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, [pendingOpen, generation, summonTick]);

  useLayoutEffect(() => {
    if (overlay || !searchable || error || !searchEdit) {
      pendingOpen.cancel();
    } else if (pendingSearch === undefined && pendingOpen.take(searchEdit.eventId, selectedItem?.id)) {
      activatePrimary();
    }
  }, [overlay, view, error, searchEdit, pendingSearch, pendingOpen]);

  const closeActions = useCallback(() => setActionMenu(null), []);

  const configurePlugin = useCallback(() => {
    setActionMenu(null);
    void commands.openPreferences({ plugin: target.pluginId }).catch(reason => setError(errorMessage(reason)));
  }, [target.pluginId, setError]);

  const chatSessions = chat && !setupRequired ? view.sessions : undefined;
  const widgetActions = useWidgetActions(actionsOpen && bundle?.has_widgets ? target.pluginId : undefined,
    bundle?.revision, () => { restoreWidgetFocus.current = true; closeActions(); }, showToast);
  const actionPanelEntries: ActionPanelEntry[] = useMemo(() => {
    if (target.pluginId === AI_CHAT_ID && chat && !setupRequired) {
      return beamChatActions({ sessions: chatSessions, drafts, dispatch, setMenu: setActionMenu,
        detach: detachable ? () => void detach(false) : undefined, settings: configurePlugin });
    }
    const entries = availableActions.map(({ action, itemId }) =>
      toPanelEntry(action, () => dispatchAction(action, itemId)),
    );
    if (chatSessions) entries.push({
      id: "__beam_chat_history", label: "Chat History", group: 0, icon: HistoryIcon,
      run: () => setActionMenu("history"),
    });
    entries.push(...widgetActions);
    if (canAsk) entries.push({
      id: "__beam_ask_ai", label: sideOpen ? "Collapse Quick AI" : "Quick AI",
      group: 98, icon: MessageSquareText, keybinding: askShortcut,
      run: () => { setActionMenu(null); toggleSide(); },
    });
    if (detachable) entries.push({
      id: "__beam_pop_out", label: popOutLabel, group: 98, icon: ExternalLink, keybinding: "mod+shift+Enter",
      run: () => { setActionMenu(null); void detach(false); },
    });
    entries.push({
      id: "__beam_configure_plugin",
      label: target.pluginId === AI_CHAT_ID ? "Beam AI Settings…" : "Configure Plugin…",
      group: 99,
      icon: Settings,
      run: configurePlugin,
    });
    return entries;
  }, [availableActions, widgetActions, chat, setupRequired, chatSessions, drafts, dispatch, dispatchAction, configurePlugin, target.pluginId, detachable, detach, popOutLabel, canAsk, sideOpen, toggleSide]);

  function toggleFilter(id: string, button: HTMLButtonElement) {
    filterTriggerRef.current = button;
    setActionMenu(null);
    setFilterId(filterId === id ? undefined : id);
    setFilterQuery("");
    setFilterActiveIndex(0);
  }

  function selectFilterOption(option: FilterOption) {
    if (!activeFilter) return;
    setMulti(undefined);
    const eventId = sessionRef.current?.dispatch({
      type: "filter_change",
      filterId: activeFilter.id,
      value: option.value,
    });
    if (activeFilter !== mainFilter) trackListChange(eventId);
    if (!option.value.startsWith("toggle:")) {
      setFilterId(undefined);
      setFilterQuery("");
    }
  }

  function handleFilterKeyDown(event: LauncherKey) {
    if (ignoreKey(event)) return;
    if (event.key === "Escape" || isEmptyBackspace(event, filterQuery)) {
      event.preventDefault();
      event.stopPropagation();
      setFilterId(undefined);
      return;
    }
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      event.stopPropagation();
      if (flatFilterOptions.length) {
        setFilterActiveIndex((i) => (i + 1) % flatFilterOptions.length);
      }
      return;
    }
    if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      event.stopPropagation();
      if (flatFilterOptions.length) {
        setFilterActiveIndex((i) => (i - 1 + flatFilterOptions.length) % flatFilterOptions.length);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const chosen = flatFilterOptions[safeFilterIndex];
      if (chosen && !event.repeat) selectFilterOption(chosen);
    }
  }

  function navigateBack(discard = false) {
    if (!active || moving || (pendingConfirmation && !discard) || pendingHandoff) return;
    pendingOpen.cancel();
    const step = backStep({
      overlay: filterOpen || !!actionMenu, selected: !!selectedIds, side: sideOpen,
      query: searchValue, presentation: tab?.presentation, canGoBack: view ? view.canGoBack : false,
      dirty: !discard && formDirty(),
    });
    switch (step) {
      case "dismiss": setFilterId(undefined); setActionMenu(null); return;
      case "deselect": setMulti(undefined); return;
      case "collapse": toggleSide(); return;
      case "clear": changeSearch(""); searchInputRef.current?.focus(); return;
      case "stay": return;
      case "confirm":
        setConfirmation({ generation, leaving: true, action: {
          id: "discard", label: "Discard changes", style: "destructive", confirmation: {
            title: "Discard changes?", description: "Your unsaved edits will be lost.", confirmLabel: "Discard",
          },
        } });
        return;
      case "pop": sessionRef.current?.dispatch({ type: "pop" }); return;
      case "exit":
        if (discard && view?.recovery) {
          const current = sessionRef.current;
          void current?.discardRecovery().then(() => {
            if (current === sessionRef.current) onPop();
          }).catch(reason => setError(errorMessage(reason)));
        } else onPop();
    }
  }

  function handleKeyDown(event: LauncherKey) {
    if (!active || moving || ignoreKey(event) || pendingConfirmation || pendingHandoff) return;
    if (detachable && matchesShortcut(event, "mod+shift+Enter")) {
      event.preventDefault();
      if (!event.repeat) void detach(false);
      return;
    }

    if (ownsEscape(event.target)) return;
    if (canAsk && matchesShortcut(event, askShortcut)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleSide();
      return;
    }
    if (view && matchesShortcut(event, launcherShortcuts.actions)) {
      event.preventDefault();
      if (event.repeat) return;
      setFilterId(undefined);
      setActionMenu(current => current === "actions" ? null : "actions");
      return;
    }

    const backspace = !actionsOpen && !hasEditor &&
      (event.target === searchInputRef.current || !(event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable]"))) &&
      isEmptyBackspace(event, filterOpen ? filterQuery : searchValue);
    if (event.key === "Escape" || backspace) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) navigateBack();
      return;
    }

    if (!view || actionMenu || filterOpen) return;

    if (view.kind === "form" && (matchesShortcut(event, shortcuts.submit) ||
        matchesShortcut(event, activePrimaryAction?.action.keybinding))) {
      event.preventDefault();
      const action = footerAction?.keybinding === shortcuts.submit && matchesShortcut(event, shortcuts.submit)
        ? footerAction : activePrimaryAction?.action;
      if (!event.repeat && action) dispatchAction(action);
      return;
    }

    const element = event.target instanceof HTMLElement ? event.target : null;
    const editing = element !== searchInputRef.current && element?.closest("input, textarea, select, [contenteditable]");
    if (batchActions?.length && flatListItems.length > 1 && !editing && pendingSearch === undefined &&
        !(element === searchInputRef.current && searchValue) && matchesShortcut(event, "mod+KeyA")) {
      event.preventDefault();
      setMulti({ anchor: selectedItem.id, ids: new Set(flatListItems.map(item => item.id)) });
      return;
    }
    const modified = event.metaKey || event.ctrlKey || event.altKey;
    if (sampler?.keybinding && matchesShortcut(event, sampler.keybinding)) {
      event.preventDefault();
      if (!event.repeat) dispatchAction(sampler);
      return;
    }
    if (editing && view.sensitiveSession && matchesShortcut(event, "mod+KeyL")) {
      const lock = boundAction(event, availableActions);
      if (lock) {
        event.preventDefault();
        if (!event.repeat) dispatchAction(lock.action, lock.itemId);
        return;
      }
    }
    if (!editing && canRunActionShortcut(event, element === searchInputRef.current ? searchInputRef.current : null)) {
      const bound = boundAction(event, availableActions);
      if (bound) {
        event.preventDefault();
        if (!event.repeat) dispatchAction(bound.action, bound.itemId);
        return;
      }
    }

    if (view.kind === "form" || editing || element?.closest("button, a")) return;

    if (flatListItems.length) {
      if (view.kind === "grid" && !modified && !event.shiftKey && !searchValue &&
          (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        const step = event.key === "ArrowLeft" ? -1 : 1;
        selectItem(flatListItems[(selectedIndex + step + flatListItems.length) % flatListItems.length].id);
        return;
      }
      const nav = event.key === "ArrowDown" || (event.ctrlKey && event.key === "n") ? 1
        : event.key === "ArrowUp" || (event.ctrlKey && event.key === "p") ? -1 : 0;
      if (nav) {
        event.preventDefault();
        const step = view.kind === "grid" ? view.columns : 1;
        const index = moveSelection(selectedIndex, flatListItems.length, nav, step);
        if (batchActions?.length && event.shiftKey && (selectedIndex + nav < 0 || selectedIndex + nav >= flatListItems.length)) return;
        selectItem(flatListItems[index].id, event.shiftKey ? event : undefined);
        return;
      }
    }

    if (!batch && !modified && !event.shiftKey && event.key === "Enter" && (activePrimaryAction || pendingSearch !== undefined)) {
      event.preventDefault();
      if (!event.repeat) activatePrimary();
    }
  }

  const documentForm = view?.kind === "form" && view.layout === "document";
  const statusBadge = view?.kind === "form" ? view.statusBadge : undefined;
  const StatusIcon = statusBadge?.icon && resolveIconGlyph(statusBadge.icon);
  const badgeIcon = view?.badge?.icon ?? bundle?.icon ?? target.icon;
  const badgeLabel = view?.badge?.label ?? target.title;
  // A row can take over Enter while the list's create shortcut stays available.
  const listPrimary = view?.kind === "list" ? view.primaryAction : undefined;
  const createHint = listPrimary?.keybinding === shortcuts.new
    ? availableActions.find(({ action }) => action.id === listPrimary.id && action.keybinding === shortcuts.new)
    : undefined;
  const separateCreate = createHint && createHint.action.id !== activePrimaryAction?.action.id;
  const primaryKeys = activePrimaryAction && (hasEditor || batch
    ? actionKeys(activePrimaryAction.action) : ["↵"]);
  const commandLabel = selectedIds ? selectedIds.size + " selected" : transform && paired && !view.badge ? view.title : badgeLabel;
  const controls = view?.controls ?? [];
  const headerTools = (chat || transform) && controls.length === 1 && controls[0].kind === "combobox";
  function changeControl(controlId: string, value: string) {
    setMulti(undefined);
    const id = dispatch({ type: "control_change", controlId, value });
    if (searchable) trackListChange(id);
  }
  const tools = controls.length > 0 && <ViewTools controls={controls} run={dispatchAction}
    activeFilter={activeFilter} toggleFilter={toggleFilter} onChange={changeControl} />;
  const back = (
    <button
      type="button"
      className="icon-button ext-back-button"
      aria-label="Back"
      title={hasEditor || searchValue ? "Back (Esc)" : "Back (Esc or Backspace)"}
      onClick={() => navigateBack()}
    >
      <ChevronLeft size={18} />
    </button>
  );
  const askButton = canAsk && <AskAIButton expanded={sideOpen} busy={sideBusy && !sideOpen} onClick={toggleSide} />;
  // Tauri's deep regions exclude interactive descendants such as inputs and buttons.
  const dragRegion = windowLock && "deep";
  const lockButton = windowLock && <WindowLock {...windowLock} />;
  const actionsLabel = chat ? "Chat actions" : "Actions";
  const actionsTrigger = (
    <button
      ref={actionsTriggerRef}
      disabled={!view}
      type="button"
      className={"actions-trigger" + (chat ? " icon-button" : "") + (actionsOpen ? " is-open" : "")}
      title={actionsLabel + " · " + formatShortcut(launcherShortcuts.actions)}
      aria-label={actionsLabel}
      aria-haspopup="menu"
      aria-expanded={!!actionMenu}
      aria-keyshortcuts={launcherShortcuts.actions}
      onClick={() => {
        setFilterId(undefined);
        setActionMenu(current => current === "actions" ? null : "actions");
      }}
    >
      {chat ? <Ellipsis size={18} aria-hidden="true" /> : <>Actions <kbd>{formatShortcut(launcherShortcuts.actions)}</kbd></>}
    </button>
  );
  const feedback = toast && (
    <span className="launcher-toast" role="status" title={toast}>
      <Check size={12} aria-hidden="true" /> <span>{toast}</span>
    </span>
  );

  return <>
    <div ref={contentRef} inert={moving || !active} aria-busy={moving}
      onFocusCapture={event => {
        if (event.target.matches(".ext-form input,.ext-form textarea")) lastField.current = event.target;
      }}
      onBlurCapture={event => {
        if (tab && contentRef.current && event.target.matches(".ext-form input,.ext-form textarea")) {
          tab.position = capturePosition(contentRef.current, event.target);
        }
      }}
      data-inline-chat={inlineChat || undefined}
      data-composition={composed ? composed.kind : undefined}
      data-compact-list={list?.headerActions ? true : undefined}
      data-view={view?.kind} tabIndex={-1} className="ext-view" onKeyDown={handleKeyDown}
      onScrollCapture={event => {
        if (screen === undefined || !(event.target instanceof HTMLElement) || !event.target.classList.contains("ext-scroll")) return;
        history.set(screen, { id: selectedItem?.id, scroll: event.target.scrollTop });
      }}
      data-resizable={style || tab ? true : undefined} data-document={documentForm || undefined} style={style}>
      {!paired && <div className="ext-topbar" data-tauri-drag-region={dragRegion}>
        {!(tab && (panel || (view?.kind === "form" && view.editor))) && back}
        {chat && <PluginIcon icon={badgeIcon} pluginId={target.pluginId} />}

        {view?.kind === "list" || view?.kind === "grid" ? (
          <>
            <input
              ref={searchInputRef}
              type="text"
              className="ext-search-input"
              autoComplete="off"
              spellCheck={false}
              placeholder={view.searchPlaceholder ?? "Filter…"}
              aria-label={view.searchPlaceholder ?? "Filter items"}
              value={searchValue}
              onBlur={() => pendingOpen.cancel()}
              onChange={(event) => changeSearch(event.target.value)}
            />
            {searchValue.length > 0 && (
              <button
                type="button"
                className="icon-button"
                aria-label="Clear filter"
                onClick={() => {
                  changeSearch("");
                  searchInputRef.current?.focus();
                }}
              >
                <X size={15} />
              </button>
            )}
            {selectedItem && <span className="sr-only" role="status">{selectedItem.title}</span>}
          </>
        ) : (
          <div className="ext-topbar-title">
            <strong>{ownTitle ? target.title : view?.title ?? target.title}</strong>
            {statusBadge && <div role="status" className={`ext-form-status ext-chip ext-chip-${statusBadge.color ?? "default"}`}>
              {StatusIcon && <StatusIcon size={15} strokeWidth={2.4} aria-hidden="true" />}
              <span>{statusBadge.label}</span>
            </div>}
            {chat && badgeLabel !== view.title && (bundle?.connection_profiles.length ?? 0) <= 1 && <span>{badgeLabel}</span>}
            {!ownTitle && view?.kind === "detail" && view.subtitle && <span>{view.subtitle}</span>}
          </div>
        )}
        {mainFilter && (
          <button
            type="button"
            className={"ext-filter-trigger" + (activeFilter === mainFilter ? " is-open" : "")}
            aria-haspopup="menu"
            aria-expanded={activeFilter === mainFilter}
            onClick={event => toggleFilter(mainFilter.id, event.currentTarget)}
          >
            {(() => {
              const Icon = mainFilter.icon ? resolveIconGlyph(mainFilter.icon) : ListFilter;
              return <Icon size={14} aria-hidden="true" />;
            })()}
            <span>{mainFilter.label}</span>
            {activeFilter === mainFilter ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        )}
        {list?.headerActions?.map(action => <InlineAction key={action.id} action={action} run={dispatchAction} />)}
        {askButton}
        {chat && !setupRequired && target.pluginId === AI_CHAT_ID && <ChatTools />}
        {chat && bundle && bundle.connection_profiles.length > 1 &&
          <Select label="Connection profile" options={bundle.connection_profiles} value={bundle.connection_profiles[0]}
            disabled={!!view.stopAction}
            onChange={name => void commands.updatePlugins({ kind: "profile", id: bundle.plugin_id, operation: "select", name })
              .catch(reason => showToast(errorMessage(reason)))} />}
        {headerTools && tools}
        {showPopOut && target.pluginId !== AI_CHAT_ID && <button className={panel ? "toolbar-button" : "icon-button"}
          title={!detachable ? "Finish or stop the reply to continue in a separate window"
            : panel ? "Continue this conversation in a separate window." : popOutLabel + " · " + formatShortcut("mod+shift+Enter")}
          aria-label={popOutLabel} disabled={moving || !detachable} onMouseDown={e => e.preventDefault()} onClick={() => void detach(false)}>
          <ExternalLink size={16} />{panel && popOutLabel}
        </button>}
        {chat && !setupRequired && actionsTrigger}
        {chatSessions && <History sessions={chatSessions} dispatch={dispatch} anchor={actionsTriggerRef}
          inlineDrafts={inlineChat ? drafts : undefined} aiDrafts={target.pluginId === AI_CHAT_ID ? drafts : undefined}
          open={actionMenu === "history"} onClose={closeActions} />}
        {documentForm && view.toolbar?.map(action => {
          const Icon = action.icon && resolveIconGlyph(action.icon);
          return <button key={action.id} type="button" className="toolbar-button ext-document-action"
            onClick={() => dispatchAction(action)}>
            {Icon && <Icon size={15} aria-hidden="true" />}
            {action.label}
          </button>;
        })}
      </div>}

      <section className={"launcher-body ext-body" + (actionsOpen ? " has-actions" : "")}>
        {!headerTools && !paired && tools}
        {view && view.kind !== "detail" && view.kind !== "transform" && view.kind !== "chat" &&
          view.status && <Status status={view.status} />}
        {activeFilter && (
          <div
            ref={filterPopoverRef}
            className="ext-filter-popover"
            role="dialog"
            aria-label={activeFilter.label} data-control={activeFilter !== mainFilter || undefined}
            data-first={activeFilter === filters?.[0] || undefined}
            onKeyDown={handleFilterKeyDown}
          >
            {activeFilter.searchable !== false && (
              <div className="ext-filter-search">
                <input
                  ref={filterInputRef}
                  type="text"
                  value={filterQuery}
                  placeholder={activeFilter.placeholder ?? "Search…"}
                  aria-label={"Search " + activeFilter.label}
                  onChange={(event) => {
                    setFilterQuery(event.target.value);
                    setFilterActiveIndex(0);
                  }}
                />
              </div>
            )}
            <div className="ext-filter-list" role="menu">
              {(() => {
                let cursor = 0;
                return filterGroupsFiltered.length > 0 ? (
                  filterGroupsFiltered.map((group, gIdx) => (
                    <Fragment key={group.title ?? `g-${gIdx}`}>
                      {gIdx > 0 && <div className="ext-filter-divider" role="separator" />}
                      {group.title && <div className="ext-filter-group-label">{group.title}</div>}
                      {group.options.map((option) => {
                        const idx = cursor++;
                        const active = idx === safeFilterIndex;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            role={option.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                            aria-checked={option.checked}
                            className={"ext-filter-option" + (active ? " is-active" : "")}
                            onMouseEnter={() => setFilterActiveIndex(idx)}
                            onClick={() => selectFilterOption(option)}
                          >
                            {option.checked !== undefined && (
                              <span className={"ext-filter-check" + (option.checked ? " is-checked" : "")}>
                                {option.checked && <Check size={11} strokeWidth={2.5} />}
                              </span>
                            )}
                            {option.color ? (
                              <span
                                className={`ext-dot ext-color-${option.color}`}
                                aria-hidden="true"
                              />
                            ) : option.icon ? (
                              (() => {
                                const Icon = resolveIconGlyph(option.icon);
                                return <Icon size={14} className="ext-filter-icon" aria-hidden="true" />;
                              })()
                            ) : null}
                            <span className="ext-filter-option-label">{option.label}</span>
                            {option.count !== undefined && (
                              <span className="ext-filter-count">{option.count}</span>
                            )}
                          </button>
                        );
                      })}
                    </Fragment>
                  ))
                ) : (
                  <div className="action-panel-empty">No matching filters</div>
                );
              })()}
            </div>
          </div>
        )}

        {!view && !error && (
          <div className="empty-state ext-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            <p role="status">Loading {target.title}…</p>
          </div>
        )}

        {view?.kind === "list" && (
          <div key={screen} className={previewId ? "ext-split" : "ext-list-only"}>
            <ListBody
              changedIds={changedIds} selectedIds={selectedIds} view={view}
              selectedIndex={selectedIndex}
              onSelect={(id, keys) => {
                selectItem(id, keys);
                if (tab?.presentation === "picker") {
                  const action = primaryAction(view, flatListItems.find(item => item.id === id));
                  if (action) dispatchAction(action.action, id);
                }
              }}
              onAction={dispatchAction}
            />
            {previewId && <aside key={previewId} aria-label="Preview">
              {!view.preview?.detail.composition && <strong>{selectedItem.title}</strong>}
              {view.preview?.itemId === previewId && <DetailBody
                view={{ ...view.preview.detail, sensitiveSession: view.sensitiveSession || view.preview.detail.sensitiveSession }}
                onAction={action => dispatchAction(action, previewId)}/>}
            </aside>}
          </div>
        )}

        {view?.kind === "form" && (
          <FormBody key={screen}
            view={view}
            acknowledgedEvent={acknowledgedEvent}
            copyTemporary={async value => { await commands.pluginCopy(target.pluginId, bundle!.revision, value, true); }}
            firstInputRef={firstFormInputRef}
            urlDrafts={urlDrafts}
            onUrlDraftChange={(fieldId, value) =>
              setUrlDrafts((prev) => ({ ...prev, [fieldId]: value }))
            }
            onFieldChange={(fieldId, value) =>
              sessionRef.current?.dispatch({ type: "form_change", fieldId, value })
            }
            onAction={dispatchAction}
            onSubmit={() => { if (activePrimaryAction) dispatchAction(activePrimaryAction.action); }}
          />
        )}

        {view?.kind === "detail" && (
          <DetailBody key={screen} view={view} onAction={dispatchAction} openLink={openLink} />
        )}

        <Suspense key={chat && view.sessions ? "chat-sessions" : `lazy:${screen ?? ""}`}
          fallback={<Status status={{ kind: "loading", message: "Loading…" }} />}>
          {chat && (setupRequired ? <div className="ext-chat ext-chat-setup">
            <div className="ext-welcome">
              <Settings size={25} aria-hidden="true" />
              <strong>{view.status?.message ?? "Set up a connection"}</strong>
              <Button onClick={configurePlugin}>Open Settings</Button>
            </div>
            {lockButton}
          </div> : <ChatBody view={view} toolRun={toolRun} tab={tab} drafts={drafts} initialPrompt={target.initialPrompt}
            ai={target.pluginId === AI_CHAT_ID ? { session: sessionRef } : undefined} composerRef={inlineChat ? composerRef : undefined} dispatch={dispatch} run={dispatchAction} openLink={openLink}
            lockButton={lockButton} feedback={feedback} grip={tab ? null : grip} />)}
          {transform && <TransformBody view={view} dispatch={dispatch}
            panes={paired} back={<>{back}{paired && askButton}</>} onControlChange={changeControl}
            acknowledgedEvent={acknowledgedEvent} run={dispatchAction} openLink={openLink} />}
          {view?.kind === "grid" && <GridBody view={view} selectedIndex={selectedIndex} select={selectItem}
            run={dispatchAction} thumbnail={thumbnail} />}
          {view?.kind === "table" && <TableBody view={view} page={table} selectedIndex={selectedIndex}
            select={selectItem} run={dispatchAction} />}
          {view?.kind === "calendar" && <CalendarBody view={view} dispatch={event => {
            if (event.type === "date_change") { setMulti(undefined); setSelection(null); }
            return dispatch(event);
          }} selectedIndex={selectedIndex} selectedIds={selectedIds} changedIds={changedIds}
            select={selectItem} run={dispatchAction} />}
        </Suspense>

        {error && (view || stopped
          ? <div className="notice ext-notice" role="alert">{error}</div>
          : <PluginRecovery target={target} message={error} back={onPop}
              retry={() => void sessionRef.current?.refresh(true)} />)}

        {!chat && <footer className="footer ext-footer" data-tauri-drag-region={dragRegion} data-create-hint={separateCreate || undefined}>
          <div className="ext-footer-left">
            {footerAction ? <>
              <button type="button" className="toolbar-button ext-form-action"
                title={footerAction.label} data-destructive={footerAction.style === "destructive" || undefined}
                onClick={() => dispatchAction(footerAction)}>
                {FooterIcon && <FooterIcon size={15} aria-hidden="true" />}
                <span>{footerAction.label}</span>
                {footerKeys && <kbd>{footerKeys.join(" ")}</kbd>}
              </button>
              {iconAction && <>
                <span className="footer-divider" aria-hidden="true" />
                <InlineAction action={iconAction} run={dispatchAction} />
              </>}
            </> : <span className="ext-command-pill" title={windowLock ? commandLabel + " · Drag to move Beam" : commandLabel}>
              <PluginIcon icon={badgeIcon} pluginId={target.pluginId} />
              <span className="ext-command-label">{commandLabel}</span>
            </span>}
            {feedback}
          </div>
          {grip}
          <div className="footer-actions">
            {activePrimaryAction && (
              <button
                type="button"
                className="open-button"
                onClick={activatePrimary}
              >
                <span>{activePrimaryAction.action.label}</span>
                {(documentForm || footerAction) && primaryKeys ? <kbd>{primaryKeys.join(" ")}</kbd> :
                  primaryKeys?.map((key, index) => <kbd key={index}>{key}</kbd>)}
                {createHint && !separateCreate && <kbd>{formatShortcut(shortcuts.new)}</kbd>}
              </button>
            )}
            {separateCreate && (
              <>
                <span className="footer-divider" aria-hidden="true" />
                <button type="button" className="open-button" title={createHint.action.label}
                  onClick={() => dispatchAction(createHint.action, createHint.itemId)}>
                  <span>{createHint.action.label}</span>
                  <kbd>{formatShortcut(shortcuts.new)}</kbd>
                </button>
              </>
            )}
            {activePrimaryAction && <span className="footer-divider" aria-hidden="true" />}
            {actionsTrigger}
            {lockButton}
          </div>
        </footer>}

        {actionsOpen && (
          <ActionPanel
            title={
              selectedIds ? commandLabel : view?.kind === "list" && selectedItem
                ? selectedItem.title
                : view?.title ?? target.title
            }
            compact={chat}
            actions={actionPanelEntries}
            actionsShortcut={launcherShortcuts.actions}
            triggerRef={actionsTriggerRef}
            onClose={closeActions}
          />
        )}
        {pendingHandoff && (
          <ConfirmDialog title={chat ? "Leave Beam AI?" : "Discard changes?"}
            description={chat ? "Opening this plugin stops active replies and discards unsent drafts." : "Opening this plugin discards your unsaved changes."}
            confirmLabel={chat ? "Leave and Open" : "Discard and Open"} returnFocus={focusTarget}
            onCancel={() => setPendingHandoff(undefined)}
            onConfirm={() => void sessionRef.current?.discardRecovery().then(pendingHandoff).catch(reason => setError(errorMessage(reason)))} />
        )}
        {pendingConfirmation?.action.confirmation && (
          <ConfirmDialog {...pendingConfirmation.action.confirmation} returnFocus={focusTarget}
            neutral={!!pendingConfirmation.itemIds && pendingConfirmation.action.style !== "destructive"}
            onCancel={() => setConfirmation(null)}
            onConfirm={() => {
              setConfirmation(null);
              if (pendingConfirmation.leaving) navigateBack(true);
              else runAction(pendingConfirmation, true);
            }}>
            {reviewIds && <div className="ext-batch-review">
              {flatListItems.filter(row => reviewIds.has(row.id)).map(row =>
                <div key={row.id}>{row.title}{row.batchNote && <small>{row.batchNote}</small>}</div>)}
            </div>}
          </ConfirmDialog>
        )}
      </section>
    </div>
    {canAsk && bundle && view && side !== "new" && <SideChat
      pluginId={target.pluginId} name={bundle.name} kind={view.kind} open={sideOpen}
      item={selectedItem?.aiCurrent ?? view.aiCurrent} placeholder={view.aiPlaceholder}
      panel={sidePanel} tab={tab} actionsShortcut={launcherShortcuts.actions}
      onTransferred={hasOtherDrafts => {
        if (!tab && !hasOtherDrafts && !hasUnsavedWork(true)) onTransferred?.();
        else toggleSide();
      }}
      active={active && !moving} toggle={toggleSide} onBusy={setSideBusy} onToast={showToast} />}
  </>;
}
