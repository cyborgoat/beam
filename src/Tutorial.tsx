import { Fragment, useEffect, useRef, useState } from "react";
import { commands, type Preferences } from "./bindings";
import { errorMessage, formatShortcut, formatShortcutParts, mac } from "./preferences-client";

function KbdGroup({ keys }: { keys: string[] }) {
  return (
    <span className="kbd-group kbd-group-sm">
      {keys.map((key, index) => (
        <Fragment key={`${key}-${index}`}>
          {!mac && index > 0 && <span className="kbd-sep" aria-hidden="true">+</span>}
          <kbd className="kbd kbd-sm">{key}</kbd>
        </Fragment>
      ))}
    </span>
  );
}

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
      title: "Welcome to Beam",
      body: mac
        ? "Beam stays in the menu bar. Open it anytime with your shortcut, or choose Open Beam from the menu."
        : "Beam stays in the system tray. Open it anytime with your shortcut, or choose Open Beam from the tray menu.",
      keys: openKeys,
    },
    {
      title: "Search and open",
      body: "Try typing an app or file name below. Use the arrow keys to move between results, then press Enter to open.",
      keys: [["↑", "↓"], ["↵"]],
    },
    {
      title: "Actions",
      body: `Select a result and press ${actionsLabel} to open Actions for Reveal, Copy Path, and more.`,
      keys: [formatShortcutParts(actionsShortcut)],
    },
    {
      title: "Make it yours",
      body: mac
        ? "Open Preferences… from the menu bar icon, or click the folder button on the right of the search bar for Search Scope — change your shortcut, theme, and watched folders."
        : "Open Preferences… from the tray icon, or click the folder button on the right of the search bar for Search Scope — change your shortcut, theme, and watched folders.",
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
      aria-label="Tutorial"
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
            Step {step + 1} of {steps.length}
          </p>
          <h2 id="tutorial-title">{current.title}</h2>
          <p id="tutorial-desc">{current.body}</p>
          {current.keys && current.keys.length > 0 && (
            <div className="tutorial-keys" aria-hidden="true">
              {current.keys.map((keys, index) => (
                <KbdGroup key={index} keys={keys} />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="tutorial-footer">
        <button type="button" className="text-button" disabled={busy} onClick={() => void finish()}>
          Skip
        </button>
        <div className="tutorial-nav">
          {step > 0 && (
            <button type="button" className="text-button" disabled={busy} onClick={back}>
              Back
            </button>
          )}
          <button type="button" className="primary-button" disabled={busy} onClick={next}>
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </aside>
  );
}
