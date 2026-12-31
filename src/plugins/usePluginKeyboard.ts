import type { RefObject } from "react";
import { shortcuts, type ListItem, type PluginView } from "@beam/plugin-sdk";
import { askShortcut } from "../ai/AskAIButton";
import { canRunActionShortcut, isEmptyBackspace, matchesShortcut } from "../shortcuts";
import { ignoreKey, useFocusRecovery, type LauncherKey } from "../useLauncherFocus";
import { boundAction } from "./actions";
import { moveSelection, ownsEscape } from "./navigation";
import type { RowModifiers, RowSelection } from "./batchSelection";
import type { usePluginActions } from "./usePluginActions";
import type { usePluginFilter } from "./usePluginFilter";

type Options = {
  enabled: boolean;
  view: PluginView | null;
  overlay: string | null;
  hasEditor: boolean;
  filter: ReturnType<typeof usePluginFilter>;
  actions: ReturnType<typeof usePluginActions>;
  actionsShortcut: string;
  toggleActions: () => void;
  detach?: () => void;
  toggleSide?: () => void;
  navigateBack: () => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  focusTarget: () => HTMLElement | null;
  searchValue: string;
  pendingSearch?: string;
  flatListItems: ListItem[];
  selectedIndex: number;
  canBatch: boolean;
  batch: boolean;
  setMulti: (selection: RowSelection) => void;
  selectItem: (id: string, keys?: RowModifiers) => void;
  activatePrimary: () => void;
};

export function usePluginKeyboard({ enabled, view, overlay, hasEditor, filter, actions, actionsShortcut,
  toggleActions, detach, toggleSide, navigateBack, searchInputRef, focusTarget, searchValue, pendingSearch,
  flatListItems, selectedIndex, canBatch, batch, setMulti, selectItem, activatePrimary }: Options) {
  const { activePrimaryAction, availableActions, dispatchAction, sampler, footerAction } = actions;
  function handleKeyDown(event: LauncherKey) {
    if (!enabled || ignoreKey(event) || overlay === "confirmation") return;
    if (detach && matchesShortcut(event, "mod+shift+Enter")) {
      event.preventDefault();
      if (!event.repeat) detach();
      return;
    }

    if (ownsEscape(event.target)) return;
    if (toggleSide && matchesShortcut(event, askShortcut)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleSide();
      return;
    }
    if (view && matchesShortcut(event, actionsShortcut)) {
      event.preventDefault();
      if (event.repeat) return;
      toggleActions();
      return;
    }

    const backspace = overlay !== "actions" && !hasEditor &&
      (event.target === searchInputRef.current || !(event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable]"))) &&
      isEmptyBackspace(event, filter.filterOpen ? filter.filterQuery : searchValue);
    if (event.key === "Escape" || backspace) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) navigateBack();
      return;
    }

    if (!view || overlay) return;

    if (view.kind === "form") {
      const submit = matchesShortcut(event, shortcuts.submit);
      const primary = activePrimaryAction?.action.keybinding;
      // Keep Enter local to pickers, tags, checklist rows and focused buttons.
      if (primary === "Enter" && matchesShortcut(event, primary) &&
          !(event.target instanceof Element && event.target.matches(
            ".ext-view, .ext-form, .ext-form [data-title] input, .ext-form [data-body] textarea",
          ))) return;
      if (submit || matchesShortcut(event, primary) || (primary === "Enter" && matchesShortcut(event, shortcuts.save))) {
        event.preventDefault();
        const action = submit && footerAction?.keybinding === shortcuts.submit
          ? footerAction : activePrimaryAction?.action;
        if (!event.repeat && action) dispatchAction(action);
        return;
      }
    }

    const element = event.target instanceof HTMLElement ? event.target : null;
    const editing = element !== searchInputRef.current && element?.closest("input, textarea, select, [contenteditable]");
    if (canBatch && flatListItems.length > 1 && !editing && pendingSearch === undefined &&
        !(element === searchInputRef.current && searchValue) && matchesShortcut(event, "mod+KeyA")) {
      event.preventDefault();
      setMulti({ anchor: flatListItems[selectedIndex].id, ids: new Set(flatListItems.map(item => item.id)) });
      return;
    }
    const modified = event.metaKey || event.ctrlKey || event.altKey;
    if (sampler?.keybinding && matchesShortcut(event, sampler.keybinding)) {
      event.preventDefault();
      if (!event.repeat) dispatchAction(sampler);
      return;
    }
    const allowShortcut = editing
      ? view.sensitiveSession && matchesShortcut(event, "mod+KeyL")
      : canRunActionShortcut(event, element === searchInputRef.current ? searchInputRef.current : null);
    const bound = allowShortcut && boundAction(event, availableActions);
    if (bound) {
      event.preventDefault();
      if (!event.repeat) dispatchAction(bound.action, bound.itemId);
      return;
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
        if (canBatch && event.shiftKey && (selectedIndex + nav < 0 || selectedIndex + nav >= flatListItems.length)) return;
        selectItem(flatListItems[index].id, event.shiftKey ? event : undefined);
        return;
      }
    }

    if (!batch && !modified && !event.shiftKey && event.key === "Enter" && (activePrimaryAction || pendingSearch !== undefined)) {
      event.preventDefault();
      if (!event.repeat) activatePrimary();
    }
  }

  useFocusRecovery(
    enabled && (overlay === "filter" || !overlay),
    () => overlay === "filter" ? filter.filterInputRef.current : focusTarget(),
    overlay === "filter" ? filter.handleFilterKeyDown : handleKeyDown,
    view?.kind === "form" ? "escape" : "all",
  );
  return handleKeyDown;
}
