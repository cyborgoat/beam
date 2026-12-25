import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { ActionItem, ListItem, PluginView } from "@beam/plugin-sdk";
import { AI_CHAT_ID, openAgentDestination } from "../ai/access";
import { commands } from "../bindings";
import { errorMessage } from "../preferences-client";
import { primaryAction, resolveActions, type ViewAction } from "./actions";
import type { PluginSession } from "./runtime";
import type { ActivePluginTarget } from "./usePluginSession";

type Options = {
  view: PluginView | null;
  target: ActivePluginTarget;
  detached: boolean;
  sessionRef: RefObject<PluginSession | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  batch?: ViewAction[];
  selectedItem?: ListItem;
  setError: (message: string) => void;
  clearSelection: () => void;
  trackListChange: (id?: number) => void;
  beforeAction: () => void;
  confirm: (entry: ViewAction) => void;
};

export function usePluginActions({ view, target, detached, sessionRef, contentRef, searchInputRef,
  batch, selectedItem, setError, clearSelection, trackListChange, beforeAction, confirm }: Options) {
  const searchable = view?.kind === "list" || view?.kind === "grid" ? view : undefined;
  const sampler = view?.kind === "form" && !detached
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
    if (itemIds) clearSelection();
    const eventId = sessionRef.current?.dispatch({ type: "action", actionId: action.id, itemId, itemIds, payload: action.payload, confirmed });
    if (searchable?.controls?.some(c => c.kind === "action" && c.action.id === action.id)) {
      trackListChange(eventId);
    }
  }, [sampler, sample, sessionRef, view, searchable, target.pluginId, setError, clearSelection, trackListChange, contentRef]);

  const dispatchAction = useCallback((action: ActionItem, itemId?: string) => {
    if (!view) return;
    beforeAction();
    const entry = batch?.find(candidate => candidate.action === action) ?? { action, itemId };
    if (action.confirmation) {
      confirm(entry);
      return;
    }
    runAction(entry);
    searchInputRef.current?.focus({ preventScroll: true });
  }, [batch, beforeAction, confirm, runAction, view, searchInputRef]);

  const activePrimaryAction = batch ? batch.find(entry => entry.action.style !== "destructive") :
    view ? primaryAction(view, selectedItem) : undefined;
  const availableActions = useMemo(() => batch ?? (view ? resolveActions(view, selectedItem) : []), [batch, view, selectedItem]);

  const [footerAction, iconAction] = view?.kind === "form"
    ? view.footerActionIds?.map(id => view.actions?.find(action => action.id === id)) ?? [] : [];
  return { sampler, runAction, dispatchAction, activePrimaryAction, availableActions, footerAction, iconAction };
}
