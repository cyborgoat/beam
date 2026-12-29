import { useLayoutEffect, useState, type RefObject } from "react";
import type { FormView } from "@beam/plugin-sdk";
import { t } from "../i18n.ts";
import { commands } from "../bindings";
import { errorMessage } from "../preferences-client";
import type { PluginSession } from "./runtime";

type Leave = { discard: () => void; afterSave?: () => void };

// A normal submit owns validation and navigation. A handoff or hide may only
// continue after the worker has actually left the edited form.
export function useFormLeave(
  form: FormView | undefined, sessionRef: RefObject<PluginSession | null>,
  content: RefObject<HTMLElement | null>, acknowledged: number, generation: number,
  saving: RefObject<{ popped: boolean } | null>, onPop: () => void, setError: (message: string) => void,
) {
  const [pending, setPending] = useState<Leave>();
  const [busy, setBusy] = useState(false);
  const [lastEdit, setLastEdit] = useState(0);
  const dirty = !!form && (!!form.dirty || lastEdit > acknowledged);
  const guard = dirty || !!form?.confirmLeave?.parentDirty;

  useLayoutEffect(() => {
    setLastEdit(0);
    setPending(undefined);
    saving.current = null;
    setBusy(false);
  }, [generation, saving]);

  useLayoutEffect(() => {
    if (!guard) {
      setPending(undefined);
      return;
    }
    const apply = (enabled: boolean) => {
      void commands.setLauncherLeaveGuard(enabled).catch(reason => setError(errorMessage(reason)));
    };
    apply(true);
    return () => apply(false);
  }, [guard, setError]);

  async function decide(save: boolean, request = pending) {
    const session = sessionRef.current;
    if (!form || !request || !session || saving.current) return;
    if (!save && !(request.afterSave && form.confirmLeave?.parentDirty)) {
      setPending(undefined);
      request.discard();
      return;
    }
    const invalid = save && content.current?.querySelector<HTMLInputElement>('.ext-form input[type="datetime-local"]:invalid');
    if (invalid) {
      setPending(undefined);
      requestAnimationFrame(() => invalid.reportValidity());
      return;
    }
    const attempt = { popped: false };
    saving.current = attempt;
    setBusy(true);
    try {
      // Discard one nested edit at a time, keeping the requested destination.
      const event = save ? { type: "form_submit" as const, actionId: form.submitActionId } : { type: "pop" as const };
      const error = await new Promise<string | undefined>(resolve => {
        if (session.dispatch(event, resolve) === undefined) resolve(t("The editor is unavailable."));
      });
      if (session !== sessionRef.current || saving.current !== attempt) return;
      setPending(undefined);
      if (error) return setError(error);
      const next = session.currentView;
      if (!next || (next.kind === "form" && next.navigationKey === form.navigationKey)) return;
      if (request.afterSave) {
        // Saving a child can itself change the parent. Ask about that item separately.
        if (next.kind === "form" && next.confirmLeave && (next.dirty || next.confirmLeave.parentDirty)) {
          setPending(request);
        } else request.afterSave();
      } else if (attempt.popped || !form.canGoBack) onPop();
    } finally {
      if (saving.current === attempt) {
        saving.current = null;
        setBusy(false);
      }
    }
  }

  function handoff(open: () => void) {
    const request = { discard: open, afterSave: open };
    // Only the parent needs a decision when the child is still untouched.
    if (!dirty && form?.confirmLeave?.parentDirty) void decide(false, request);
    else setPending(request);
  }

  return { dirty, guard, pending, busy, handoff, decide, setPending, setLastEdit };
}
