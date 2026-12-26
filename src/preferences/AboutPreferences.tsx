import { t } from "../i18n.ts";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import beamIcon from "../../src-tauri/icons/128x128@2x.png";
import { commands, type AboutLink } from "../bindings";
import { errorMessage } from "../preferences-client";
import { Button } from "../ui/controls";

export function AboutPreferences({ version }: { version: string }) {
  const [error, setError] = useState("");
  const [checkingForUpdates, setCheckingForUpdates] = useState(false);
  const [updateError, setUpdateError] = useState("");
  function openCredit(link: AboutLink) {
    setError("");
    void commands.openAboutLink(link).catch(reason => setError(errorMessage(reason)));
  }

  async function checkForUpdates() {
    setCheckingForUpdates(true);
    setUpdateError("");
    try {
      await commands.checkForUpdates();
    } catch {
      setUpdateError(t("Couldn’t check for updates. Try again in a moment."));
    } finally {
      setCheckingForUpdates(false);
    }
  }

  return (
    <section className="about-beam" aria-label={t("About Beam")}>
      <img src={beamIcon} width={96} height={96} alt="Beam" />
      <p className="about-version">{t("Version")} {version}</p>
      <Button disabled={checkingForUpdates} onClick={() => void checkForUpdates()}>
        <RefreshCw size={13} className={checkingForUpdates ? "spin" : undefined} />
        {checkingForUpdates ? t("Checking…") : t("Check for Updates…")}
      </Button>
      {updateError && <p className="preference-feedback" role="alert">{updateError}</p>}
      <p className="about-credit">
        © {new Date().getFullYear()} <button type="button" role="link" onClick={() => openCredit("organization")}>x21labs</button>
        {" by "}<button type="button" role="link" onClick={() => openCredit("author")}>cyborgoat</button>
      </p>
      {error && <p className="preferences-error" role="alert">{error}</p>}
    </section>
  );
}
