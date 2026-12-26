"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { BeamAIIcon } from "./beam-ai-icon";
import { ArrowUp, Check, CheckCheck, Circle, RotateCcw } from "lucide-react";
import { useState } from "react";

export function ChatDemo({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const proposed = [t("Check the route map"), t("Approve the cover"), t("Send the guide to print")];
  const [step, setStep] = useState<"answer" | "review" | "done">("answer");
  const [selected, setSelected] = useState(proposed);
  const reviewing = step === "review";
  const added = proposed.filter(task => selected.includes(task));

  function reset() {
    setSelected(proposed);
    setStep("answer");
  }

  return (
    <div className="rounded-3xl border border-border bg-muted p-2.5 sm:p-6">
      <div className="overflow-hidden rounded-2xl border border-black/10 bg-surface text-sm shadow-[0_10px_30px_-12px_#1b212c30]">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <BeamAIIcon size={18} />
          <span className="font-semibold">Beam AI</span>
          <span className="ml-auto text-xs text-muted-foreground">{t("Demo · Sample webpage")}</span>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <div key={step} className="chat-example min-h-55 space-y-4 p-4 sm:p-5">
            <p className="ml-auto w-fit max-w-[92%] rounded-2xl rounded-br-sm bg-muted px-3 py-2">
              {step === "answer" ? t("What’s left on the trail guide checklist?") : t("Add the open items to my tasks for tomorrow.")}
            </p>
            {step === "answer" ? (
              <p>{t("The launch page lists three unfinished tasks. Check the map and cover before sending the guide to print.")}</p>
            ) : reviewing ? (
              <p>{t("Choose which tasks to add to your Work list.")}</p>
            ) : (
              <p>{t(added.length === 1 ? "Added {0} task to Work for tomorrow." : "Added {0} tasks to Work for tomorrow.", added.length)}</p>
            )}
            <fieldset>
              <legend className="mb-1 text-xs font-medium text-muted-foreground">
                {step === "answer" ? t("Trail guide · Launch checklist") : t(reviewing ? "Review changes · Work · Tomorrow" : "Added · Work · Tomorrow")}
              </legend>
              {(step === "done" ? added : proposed).map(task => (
                <div key={task} className="flex min-h-9 items-center gap-2.5 border-t border-border">
                  {reviewing ? (
                    <label className="flex w-full cursor-pointer items-center gap-2.5 py-2">
                      <input type="checkbox" className="size-4 accent-primary" checked={selected.includes(task)}
                        onChange={event => setSelected(event.target.checked ? [...selected, task] : selected.filter(item => item !== task))} />
                      {task}
                    </label>
                  ) : (
                    <>{step === "done" ? <Check size={15} aria-hidden="true" /> : <Circle size={15} aria-hidden="true" className="text-muted-foreground" />}{task}</>
                  )}
                </div>
              ))}
            </fieldset>
          </div>
        </div>
        <div className="flex min-h-15 items-center justify-between gap-2 border-t border-border px-4 py-2">
          {step === "answer" ? (
            <button type="button" className="flex w-full cursor-pointer items-center justify-between gap-3 py-1 text-left font-medium hover:underline"
              onClick={() => setStep("review")}>
              {t("Choose tasks for tomorrow")} <span className="rounded-full bg-primary p-2 text-primary-foreground"><ArrowUp size={16} aria-hidden="true" /></span>
            </button>
          ) : (
            <>
              <button type="button" className="flex cursor-pointer items-center gap-2 py-2 text-muted-foreground hover:text-foreground" onClick={reset}>
                <RotateCcw size={14} aria-hidden="true" /> {reviewing ? t("Cancel") : t("Replay demo")}
              </button>
              {reviewing && (
                <button type="button" disabled={!selected.length} onClick={() => setStep("done")}
                  className="flex cursor-pointer items-center gap-2 rounded-lg bg-primary px-3 py-2 font-medium text-primary-foreground disabled:cursor-default disabled:opacity-40">
                  <CheckCheck size={15} aria-hidden="true" /> {t("Apply ({0})", selected.length)}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
