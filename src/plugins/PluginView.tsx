import { listen } from "@tauri-apps/api/event";
import { shortcuts, type ActionItem, type FilterOption, type ListItem } from "@beam/plugin-sdk";
import { Check, ChevronDown, ChevronLeft, ChevronUp, ListFilter, LoaderCircle, RotateCw, Settings, X } from "lucide-react";
import { Component, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PendingOpen } from "../launcherActivation";
import { ignoreKey, useFocusRecovery, type LauncherKey } from "../useLauncherFocus";
import { ActionPanel, type ActionPanelEntry } from "../ActionPanel";
import { commands, type LauncherShortcuts } from "../bindings";
import { PluginIcon, resolveIconGlyph } from "../PluginIcon";
import { errorMessage } from "../preferences-client";
import { canRunActionShortcut, formatShortcut, isEmptyBackspace, matchesShortcut } from "../shortcuts";
import { Button, ConfirmDialog } from "../ui/controls";
import { actionKeys, boundAction, primaryAction, resolveActions, toPanelEntry, type ViewAction } from "./actions";
import { DetailBody, FormBody, ListBody } from "./PluginBodies";
import { usePluginHeight } from "./usePluginHeight";
import { usePluginSession, type ActivePluginTarget } from "./usePluginSession";

export type { ActivePluginTarget } from "./usePluginSession";

type Props = {
  target: ActivePluginTarget;
  revision: number;
  summonTick: number;
  launcherShortcuts: LauncherShortcuts;
  onPop: () => void;
};

class PluginRenderBoundary extends Component<{
  children: ReactNode;
  fallback: ReactNode;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function PluginView(props: Props) {
  const [retry, setRetry] = useState(0);
  return (
    <PluginRenderBoundary key={`${props.target.pluginId}/${props.target.commandId}:${retry}`}
      fallback={(
        <section className="ext-view ext-render-error" role="alert">
          <p>This plugin could not display its view.</p>
          <div>
            <Button onClick={props.onPop}>Back</Button>
            <Button onClick={() => setRetry((attempt) => attempt + 1)}>Reload</Button>
          </div>
        </section>
      )}>
      <PluginContent {...props} />
    </PluginRenderBoundary>
  );
}

function PluginContent({ target, revision, summonTick, launcherShortcuts, onPop }: Props) {
  const [toast, setToast] = useState("");
  const [selection, setSelection] = useState<{ id: string; index: number; returning?: boolean } | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [filterActiveIndex, setFilterActiveIndex] = useState(0);
  const [urlDrafts, setUrlDrafts] = useState<Record<string, string>>({});
  const [confirmation, setConfirmation] = useState<(ViewAction & { generation: number }) | null>(null);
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

  const { sessionRef, view, bundle, error, setError, generation, acknowledgedEvent } =
    usePluginSession(target, revision, onPop, showToast);
  const { height, grip, style } = usePluginHeight(contentRef, target.pluginId, view?.preferredHeight);
  const pendingConfirmation = view && confirmation?.generation === generation ? confirmation : null;
  const pendingSearch = searchEdit && searchEdit.eventId > acknowledgedEvent ? searchEdit.value : undefined;
  const searchValue = view?.kind === "list" ? pendingSearch ?? view.searchValue ?? "" : "";

  useEffect(() => {
    setActionsOpen(false);
    setFilterOpen(false);
    setConfirmation(null);
    setUrlDrafts({});
    setSearchEdit(undefined);
  }, [generation]);

  useEffect(() => {
    if (view?.kind !== "list") {
      setSearchEdit(undefined);
      setSelection(current => current && { ...current, returning: true });
    }
  }, [view?.kind]);

  function changeSearch(value: string) {
    pendingOpen.cancel();
    const eventId = sessionRef.current?.dispatch({ type: "search_change", value });
    if (eventId !== undefined) setSearchEdit({ eventId, value });
  }

  const focusTarget = useCallback(() =>
    searchInputRef.current ?? contentRef.current?.querySelector<HTMLElement>("[data-field-focus] button, input[data-field-focus]") ??
      firstFormInputRef.current ?? contentRef.current?.querySelector("textarea") ?? contentRef.current, []);

  const formLayout = view?.kind === "form" ? view.layout : undefined;
  // The active layer owns focus. Do not refocus the editor on every worker render.
  const overlay = pendingConfirmation ? "confirmation" : actionsOpen ? "actions" : filterOpen ? "filter" : null;
  useLayoutEffect(() => {
    if (overlay === "filter") filterInputRef.current?.focus();
    else if (!overlay) focusTarget()?.focus({ preventScroll: true });
  }, [view?.kind, formLayout, summonTick, focusTarget, overlay]);
  useFocusRecovery(
    overlay === "filter" || (!overlay && view?.kind !== "form"),
    () => overlay === "filter" ? filterInputRef.current : focusTarget(),
    overlay === "filter" ? handleFilterKeyDown : handleKeyDown,
  );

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
        setFilterOpen(false);
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [filterOpen]);

  const flatListItems: ListItem[] = useMemo(() => {
    if (!view || view.kind !== "list") return [];
    return view.sections.flatMap((section) => section.items);
  }, [view]);

  // On return a split view may already be previewing a newly created or moved item.
  const selectionId = view?.kind === "list" && (!selection || selection.returning)
    ? view.preview?.itemId ?? selection?.id : selection?.id;
  const foundIndex = flatListItems.findIndex((item) => item.id === selectionId);
  const selectedIndex = foundIndex >= 0 ? foundIndex : Math.min(selection?.index ?? 0, flatListItems.length - 1);
  const selectedItem = flatListItems[selectedIndex];
  const previewId = view?.kind === "list" && view.split ? selectedItem?.id : undefined;
  useEffect(() => {
    if (!previewId) return;
    const timer = setTimeout(() => sessionRef.current?.dispatch({type:"selection_change",itemId:previewId}), 60);
    return () => clearTimeout(timer);
  }, [previewId, generation]);

  useEffect(() => {
    if (!bundle?.permissions.includes("notes:folder")) return;
    let timer: ReturnType<typeof setTimeout>;
    const stop = listen("beam://notes-changed", () => {
      clearTimeout(timer);
      timer = setTimeout(() => sessionRef.current?.dispatch({type:"notes_change"}), 250);
    });
    return () => { clearTimeout(timer); void stop.then(remove => remove()); };
  }, [bundle]);

  useEffect(() => {
    if (!selectedItem) return;
    setSelection((current) => current?.id === selectedItem.id && current.index === selectedIndex && !current.returning
      ? current : { id: selectedItem.id, index: selectedIndex });
    document.getElementById(`beam-ext-option-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, selectedItem, height]);

  function selectItem(id: string) {
    const index = flatListItems.findIndex((item) => item.id === id);
    if (index < 0) return;
    pendingOpen.cancel();
    if (pendingSearch !== undefined && searchEdit) setSearchEdit({ ...searchEdit, choice: id });
    setSelection({ id, index });
    searchInputRef.current?.focus({ preventScroll: true });
  }

  const runAction = useCallback(({ action, itemId }: ViewAction, confirmed?: true) => {
    if (view?.kind === "form" && confirmed && action.id === "discard" && view.dirty) {
      sessionRef.current?.dispatch({ type: "pop" });
      return;
    }
    if (view?.kind === "form" && action.id === view.submitActionId) {
      sessionRef.current?.dispatch({ type: "form_submit", actionId: action.id, confirmed });
      return;
    }
    sessionRef.current?.dispatch({ type: "action", actionId: action.id, itemId, payload: action.payload, confirmed });
  }, [sessionRef, view]);

  const dispatchAction = useCallback((action: ActionItem, itemId?: string) => {
    if (!view) return;
    pendingOpen.cancel();
    setActionsOpen(false);
    if (action.confirmation) {
      setConfirmation({ action, itemId, generation });
      return;
    }
    runAction({ action, itemId });
    if (view.kind === "list") searchInputRef.current?.focus({ preventScroll: true });
  }, [generation, pendingOpen, runAction, view]);

  const filterGroupsFiltered = useMemo(() => {
    if (!view || view.kind !== "list" || !view.filter) return [];
    const q = filterQuery.trim().toLowerCase();
    return view.filter.groups
      .map((group) => ({
        ...group,
        options: q
          ? group.options.filter((opt) => opt.label.toLowerCase().includes(q))
          : group.options,
      }))
      .filter((group) => group.options.length > 0);
  }, [view, filterQuery]);

  const flatFilterOptions: FilterOption[] = useMemo(
    () => filterGroupsFiltered.flatMap((group) => group.options),
    [filterGroupsFiltered],
  );

  const safeFilterIndex = flatFilterOptions.length
    ? Math.min(filterActiveIndex, flatFilterOptions.length - 1)
    : 0;

  const activePrimaryAction = view ? primaryAction(view, selectedItem) : undefined;
  const availableActions = useMemo(() => view ? resolveActions(view, selectedItem) : [], [view, selectedItem]);

  function activatePrimary() {
    if (view?.kind === "list" && pendingSearch !== undefined && searchEdit) {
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
    if (overlay || view?.kind !== "list" || error || !searchEdit) {
      pendingOpen.cancel();
    } else if (pendingSearch === undefined && pendingOpen.take(searchEdit.eventId, selectedItem?.id)) {
      activatePrimary();
    }
  }, [overlay, view, error, searchEdit, pendingSearch, pendingOpen]);

  const closeActions = useCallback(() => setActionsOpen(false), []);

  const actionPanelEntries: ActionPanelEntry[] = useMemo(() => {
    const entries = availableActions.map(({ action, itemId }) =>
      toPanelEntry(action, () => dispatchAction(action, itemId)),
    );
    entries.push({
      id: "__beam_configure_plugin",
      label: "Configure Plugin…",
      group: 99,
      icon: Settings,
      run: () => {
        setActionsOpen(false);
        void commands
          .openPreferences({ plugin: target.pluginId })
          .catch((reason) => setError(errorMessage(reason)));
      },
    });
    return entries;
  }, [availableActions, dispatchAction, setError, target.pluginId]);

  function selectFilterOption(option: FilterOption) {
    if (!view || view.kind !== "list" || !view.filter) return;
    sessionRef.current?.dispatch({
      type: "filter_change",
      filterId: view.filter.id,
      value: option.value,
    });
    if (!option.value.startsWith("toggle:")) {
      setFilterOpen(false);
      setFilterQuery("");
    }
  }

  function handleFilterKeyDown(event: LauncherKey) {
    if (ignoreKey(event)) return;
    if (event.key === "Escape" || isEmptyBackspace(event, filterQuery)) {
      event.preventDefault();
      event.stopPropagation();
      setFilterOpen(false);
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

  function navigateBack() {
    pendingOpen.cancel();
    if (view?.kind === "form" && view.dirty) {
      dispatchAction({id:"discard", label:"Discard changes", style:"destructive", confirmation:{
        title:"Discard changes?", description:"Your unsaved edits will be lost.", confirmLabel:"Discard"
      }});
    } else if (view) sessionRef.current?.dispatch({ type: "pop" });
    else onPop();
  }

  function handleKeyDown(event: LauncherKey) {
    if (ignoreKey(event) || pendingConfirmation) return;

    if (event.target instanceof Element && event.target.closest(".icon-picker:has([aria-expanded=true]), .ui-select-content")) return;
    if (view && matchesShortcut(event, launcherShortcuts.actions)) {
      event.preventDefault();
      if (event.repeat) return;
      setFilterOpen(false);
      setActionsOpen((open) => !open);
      return;
    }

    const backspace = !actionsOpen && view?.kind !== "form" &&
      isEmptyBackspace(event, filterOpen ? filterQuery : searchValue);
    if (event.key === "Escape" || backspace) {
      event.preventDefault();
      if (event.repeat) return;
      if (filterOpen || actionsOpen) {
        setFilterOpen(false);
        setActionsOpen(false);
      } else if (view?.kind === "list" && searchValue.length > 0) {
        changeSearch("");
        searchInputRef.current?.focus();
      } else {
        navigateBack();
      }
      return;
    }

    if (!view || actionsOpen || filterOpen) return;

    if (view.kind === "form" && (matchesShortcut(event, shortcuts.submit) ||
        matchesShortcut(event, activePrimaryAction?.action.keybinding))) {
      event.preventDefault();
      if (!event.repeat && activePrimaryAction) dispatchAction(activePrimaryAction.action);
      return;
    }

    const element = event.target instanceof HTMLElement ? event.target : null;
    const editing = element !== searchInputRef.current && element?.closest("input, textarea, select, [contenteditable]");
    const modified = event.metaKey || event.ctrlKey || event.altKey;
    if (!editing && canRunActionShortcut(event, element === searchInputRef.current ? searchInputRef.current : null)) {
      const bound = boundAction(event, availableActions);
      if (bound) {
        event.preventDefault();
        if (!event.repeat) dispatchAction(bound.action, bound.itemId);
        return;
      }
    }

    if (view.kind === "form" || editing || element?.closest("button, a")) return;

    if (view.kind === "list" && flatListItems.length) {
      const nav = event.key === "ArrowDown" || (event.ctrlKey && event.key === "n") ? 1
        : event.key === "ArrowUp" || (event.ctrlKey && event.key === "p") ? -1 : 0;
      if (nav) {
        event.preventDefault();
        const index = (selectedIndex + nav + flatListItems.length) % flatListItems.length;
        selectItem(flatListItems[index].id);
        return;
      }
    }

    if (!modified && !event.shiftKey && event.key === "Enter" && (activePrimaryAction || pendingSearch !== undefined)) {
      event.preventDefault();
      if (!event.repeat) activatePrimary();
    }
  }

  const documentForm = view?.kind === "form" && view.layout === "document";
  const badgeIcon = view?.badge?.icon ?? bundle?.icon ?? target.icon;
  const badgeLabel = view?.badge?.label ?? target.title;
  // A row can take over Enter while the list's create shortcut stays available.
  const listPrimary = view?.kind === "list" ? view.primaryAction : undefined;
  const createHint = listPrimary?.keybinding === shortcuts.new
    ? availableActions.find(({ action }) => action.id === listPrimary.id && action.keybinding === shortcuts.new)
    : undefined;
  const separateCreate = createHint && createHint.action.id !== activePrimaryAction?.action.id;
  const primaryKeys = activePrimaryAction && (view?.kind === "form" ? actionKeys(activePrimaryAction.action) : ["↵"]);

  return (
    <div ref={contentRef} tabIndex={-1} className="ext-view" onKeyDown={handleKeyDown}
      data-resizable={style ? true : undefined} data-document={documentForm || undefined} style={style}>
      <div className="ext-topbar">
        <button
          type="button"
          className="icon-button ext-back-button"
          aria-label="Back"
          title={view?.kind === "form" || searchValue ? "Back (Esc)" : "Back (Esc or Backspace)"}
          onClick={navigateBack}
        >
          <ChevronLeft size={18} />
        </button>

        {view?.kind === "list" ? (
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
            {view.filter && (
              <button
                ref={filterTriggerRef}
                type="button"
                className={"ext-filter-trigger" + (filterOpen ? " is-open" : "")}
                aria-haspopup="menu"
                aria-expanded={filterOpen}
                onClick={() => {
                  setActionsOpen(false);
                  setFilterOpen((open) => !open);
                  setFilterQuery("");
                  setFilterActiveIndex(0);
                }}
              >
                {(() => {
                  const Icon = view.filter.icon ? resolveIconGlyph(view.filter.icon) : ListFilter;
                  return <Icon size={14} aria-hidden="true" />;
                })()}
                <span>{view.filter.label}</span>
                {filterOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            )}
          </>
        ) : (
          <div className="ext-topbar-title">
            <strong>{view?.title ?? target.title}</strong>
            {view?.kind === "detail" && view.subtitle && <span>{view.subtitle}</span>}
          </div>
        )}
        {documentForm && view.toolbar?.map(action => {
          const Icon = action.icon && resolveIconGlyph(action.icon);
          return <button key={action.id} type="button" className="toolbar-button ext-document-action"
            onClick={() => dispatchAction(action)}>
            {Icon && <Icon size={15} aria-hidden="true" />}
            {action.label}
          </button>;
        })}
      </div>

      <section className={"launcher-body ext-body" + (actionsOpen ? " has-actions" : "")}>
        {view?.kind === "list" && filterOpen && view.filter && (
          <div
            ref={filterPopoverRef}
            className="ext-filter-popover"
            role="dialog"
            aria-label="Filter options"
            onKeyDown={handleFilterKeyDown}
          >
            {view.filter.searchable !== false && (
              <div className="ext-filter-search">
                <input
                  ref={filterInputRef}
                  type="text"
                  value={filterQuery}
                  placeholder={view.filter.placeholder ?? "Search…"}
                  aria-label="Filter options"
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
                            role="menuitemcheckbox"
                            aria-checked={Boolean(option.checked)}
                            className={"ext-filter-option" + (active ? " is-active" : "")}
                            onMouseEnter={() => setFilterActiveIndex(idx)}
                            onClick={() => selectFilterOption(option)}
                          >
                            <span className={"ext-filter-check" + (option.checked ? " is-checked" : "")}>
                              {option.checked && <Check size={11} strokeWidth={2.5} />}
                            </span>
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
          <div className={previewId ? "ext-split" : "ext-list-only"}>
            <ListBody
              view={view}
              selectedIndex={selectedIndex}
              onSelect={selectItem}
              onAction={dispatchAction}
            />
            {previewId && <aside key={previewId} aria-label="Preview">
              <strong>{selectedItem.title}</strong>
              {view.preview?.itemId === previewId && <DetailBody view={view.preview.detail} onAction={dispatchAction}/>}
            </aside>}
          </div>
        )}

        {view?.kind === "form" && (
          <FormBody
            view={view}
            acknowledgedEvent={acknowledgedEvent}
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
          <DetailBody view={view} onAction={dispatchAction} openLink={bundle?.permissions.includes("open_url") ?
            url => void sessionRef.current?.openLink(url).catch(reason=>setError(String(reason))) : undefined}/>
        )}

        {error && (
          <div className="notice ext-notice" role="alert">
            <span>{error}</span>
            {!view && (
              <Button onClick={() => void sessionRef.current?.refresh(true)}>
                <RotateCw size={12} /> Reload
              </Button>
            )}
          </div>
        )}

        <footer className="footer ext-footer" data-create-hint={separateCreate || undefined}>
          <div className="ext-footer-left">
            <span className="ext-command-pill" title={badgeLabel}>
              <PluginIcon icon={badgeIcon} />
              <span className="ext-command-label">{badgeLabel}</span>
            </span>
            {toast && (
              <span className="launcher-toast" role="status" title={toast}>
                <Check size={12} aria-hidden="true" /> <span>{toast}</span>
              </span>
            )}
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
                {documentForm && primaryKeys ? <kbd>{primaryKeys.join(" ")}</kbd> :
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
            <button
              ref={actionsTriggerRef}
              disabled={!view}
              type="button"
              className={"actions-trigger" + (actionsOpen ? " is-open" : "")}
              aria-haspopup="menu"
              aria-expanded={actionsOpen}
              aria-keyshortcuts={launcherShortcuts.actions}
              onClick={() => {
                setFilterOpen(false);
                setActionsOpen((open) => !open);
              }}
            >
              Actions <kbd>{formatShortcut(launcherShortcuts.actions)}</kbd>
            </button>
          </div>
        </footer>

        {actionsOpen && (
          <ActionPanel
            title={
              view?.kind === "list" && selectedItem
                ? selectedItem.title
                : view?.title ?? target.title
            }
            actions={actionPanelEntries}
            actionsShortcut={launcherShortcuts.actions}
            triggerRef={actionsTriggerRef}
            onClose={closeActions}
          />
        )}
        {pendingConfirmation?.action.confirmation && (
          <ConfirmDialog {...pendingConfirmation.action.confirmation} returnFocus={focusTarget}
            onCancel={() => setConfirmation(null)}
            onConfirm={() => {
              setConfirmation(null);
              runAction(pendingConfirmation, true);
            }} />
        )}
      </section>
    </div>
  );
}
