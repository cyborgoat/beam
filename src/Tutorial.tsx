import { t } from "./i18n.ts";
import { useEffect, useRef, useState } from "react";
import { commands, type Preferences } from "./bindings";
import { errorMessage, formatShortcut, formatShortcutParts, mac } from "./preferences-client";
import { ShortcutKeys } from "./ShortcutKeys";

interface TutorialStep {
  title: string;
  body: string;
  keys?: string[][];
}

const SEARCH_STEP = 1;
const ACTIONS_STEP = 2;

function stepsFor(shortcut: string | null, actionsShortcut: string): TutorialStep[] {
  const openKeys = shortcut ? [formatShortcutParts(shortcut)] : undefined;
  const actionsLabel = formatShortcut(actionsShortcut);
  return [
    {
      title: t("Welcome to Beam"),
      body: mac
        ? t("Beam stays in the menu bar. Open it anytime with your shortcut, or choose Open Beam from the menu.")
        : t("Beam stays in the system tray. Open it anytime with your shortcut, or choose Open Beam from the tray menu."),
      keys: openKeys,
    },
    {
      title: t("Search and open"),
      body: t("Try typing an app or file name above. Use the arrow keys to move between results, then press Enter to open."),
      keys: [["↑", "↓"], ["↵"]],
    },
    {
      title: t("Actions"),
      body: t("Select a result and press {0} to open Actions for Reveal, Copy Path, and more.", actionsLabel),
      keys: [formatShortcutParts(actionsShortcut)],
    },
    {
      title: t("Make it yours"),
      body: t("Press Tab to open your search as a Quick AI draft. Open Settings… from the {0} icon to change your shortcut, theme, and Search Scope.", mac ? t("menu bar") : t("tray")),
    },
  ];
}

interface TutorialProps {
  shortcut: string | null;
  actionsShortcut: string;
  hasQuery: boolean;
  actionsOpen: boolean;
  onComplete: (settings: Preferences) => void;
  onError: (message: string) => void;
}

export function Tutorial({ shortcut, actionsShortcut, hasQuery, actionsOpen, onComplete, onError }: TutorialProps) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const advancedSearch = useRef(false);
  const advancedActions = useRef(false);
  const steps = stepsFor(shortcut, actionsShortcut);
  const last = step >= steps.length - 1;
  const current = steps[step];

  useEffect(() => {
    if (step === SEARCH_STEP && hasQuery && !advancedSearch.current) {
      advancedSearch.current = true;
      setStep(SEARCH_STEP + 1);
    }
  }, [hasQuery, step]);

  useEffect(() => {
    if (step === ACTIONS_STEP && actionsOpen && !advancedActions.current) {
      advancedActions.current = true;
      setStep(ACTIONS_STEP + 1);
    }
  }, [actionsOpen, step]);

  async function finish() {
    if (busy) return;
    setBusy(true);
    try {
      onComplete(await commands.completeTutorial());
    } catch (reason: unknown) {
      setBusy(false);
      onError(errorMessage(reason));
    }
  }

  function next() {
    if (last) void finish();
    else setStep((value) => value + 1);
  }

  function back() {
    setStep((value) => Math.max(0, value - 1));
  }

  return (
    <aside
      className="tutorial-tip"
      aria-label={t("Tutorial")}
      aria-labelledby="tutorial-title"
      aria-describedby="tutorial-desc"
    >
      <div className="tutorial-tip-main">
        <div className="tutorial-progress" aria-hidden="true">
          {steps.map((_, index) => (
            <span key={index} className={"tutorial-dot" + (index === step ? " is-active" : "")} />
          ))}
        </div>
        <div className="tutorial-tip-copy">
          <p className="tutorial-step-label">
            {t("Step {0} of {1}", step + 1, steps.length)}
          </p>
          <h2 id="tutorial-title">{current.title}</h2>
          <p id="tutorial-desc">{current.body}</p>
          {current.keys && current.keys.length > 0 && (
            <div className="tutorial-keys" aria-hidden="true">
              {current.keys.map((keys, index) => (
                <ShortcutKeys key={index} keys={keys} />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="tutorial-footer">
        <button type="button" className="text-button" disabled={busy} onClick={() => void finish()}>
          {t("Skip")} </button>
        <div className="tutorial-nav">
          {step > 0 && (
            <button type="button" className="text-button" disabled={busy} onClick={back}>
              {t("Back")} </button>
          )}
          <button type="button" className="primary-button" disabled={busy} onClick={next}>
            {last ? t("Done") : t("Next")}
          </button>
        </div>
      </div>
    </aside>
  );
}
