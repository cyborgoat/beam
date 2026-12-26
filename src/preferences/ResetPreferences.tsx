import { t } from "../i18n.ts";
import { useRef, useState } from "react";
import { commands, type ResetMode } from "../bindings";
import { errorMessage } from "../preferences-client";
import { Button, ConfirmDialog, Input } from "../ui/controls";

export function ResetPreferences({ disabled, first }: { disabled: boolean; first: boolean }) {
  const [mode, setMode] = useState<ResetMode>();
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resetButton = useRef<HTMLButtonElement>(null);
  const eraseButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const erasing = mode === "erase";
  const ready = !erasing || confirmation === "ERASE";

  function close() {
    setMode(undefined);
    setConfirmation("");
    setError("");
  }

  async function confirm() {
    if (!mode || busy || !ready) return;
    setBusy(true);
    setError("");
    try {
      await commands.resetBeam(mode, confirmation);
    } catch (reason) {
      setBusy(false);
      setError(errorMessage(reason));
    }
  }

  return <>
    <h2 className={"preferences-section-label" + (first ? " preferences-section-label-first" : "")}>{t("Reset Beam")}</h2>
    <div className="preference-card">
      <div className="hotkey-row">
        <span className="hotkey-row-title">{t("Keep installed plugins and their data")}</span>
        <Button ref={resetButton} disabled={disabled} onClick={() => setMode("settings")}>{t("Reset Settings…")}</Button>
      </div>
      <div className="hotkey-row">
        <span className="hotkey-row-title">{t("Remove all local Beam data")}</span>
        <Button ref={eraseButton} disabled={disabled} onClick={() => setMode("erase")}>{t("Erase All Data…")}</Button>
      </div>
    </div>
    {mode && <ConfirmDialog
      title={erasing ? t("Erase all Beam data?") : t("Reset Beam settings?")}
      description={erasing
        ? t("Beam will restart and permanently erase settings, installed plugins, saved data, vaults, chat history, reminders and connection keys on this device. External files and notebooks stay in place.")
        : t("Beam will restart with default settings and search folders. This clears Favorites, search history and widget layouts. Plugins, their settings, permissions and saved data are kept.")}
      confirmLabel={erasing ? t("Erase and Restart") : t("Reset and Restart")}
      initialFocus={erasing ? field : "cancel"} returnFocus={erasing ? eraseButton : resetButton}
      confirmDisabled={!ready} busy={busy} error={error} onCancel={close} onConfirm={() => void confirm()}>
      {erasing && <label className="erase-confirmation">{t("Type ERASE to confirm")} <Input autoComplete="off" spellCheck={false} value={confirmation} disabled={busy}
          ref={field} onChange={event => setConfirmation(event.target.value)} />
      </label>}
      {busy && <p role="status">{t("Waiting for editors to close and Beam to restart…")}</p>}
    </ConfirmDialog>}
  </>;
}
