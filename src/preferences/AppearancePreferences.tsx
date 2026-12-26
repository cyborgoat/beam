import { t } from "../i18n.ts";
import { Check, RotateCcw } from "lucide-react";
import { commands, type Preferences } from "../bindings";
import { DEFAULT_OPACITY, MIN_OPACITY, MAX_OPACITY } from "../preferences-client";
import type { searchSettings } from "../settingsSearch";

export function AppearancePreferences({ settings, matches, busy, error, run, shownOpacity, updateOpacity }: {
  settings: Preferences;
  matches: ReturnType<typeof searchSettings>;
  busy: boolean;
  error: string;
  run: (action: () => Promise<Preferences>) => Promise<void>;
  shownOpacity: number;
  updateOpacity: (value: number, message?: string) => void;
}) {
  const { visibleThemes, showOpacity } = matches;
  return (
    <>
      <header className="preferences-header">
        <h1>{t("Appearance")}</h1>
      </header>

      {visibleThemes.length > 0 && (
        <fieldset className="theme-fieldset" disabled={busy}>
          <legend className="preferences-section-label preferences-section-label-first">{t("Theme")}</legend>
          <div className="theme-grid">
            {visibleThemes.map(({ value, label }) => {
              const selected = settings.appearance === value;
              return (
                <label key={value} className={"theme-card" + (selected ? " is-selected" : "")}>
                  <input className="sr-only" type="radio" name="appearance" value={value} checked={selected}
                    onChange={() => void run(() => commands.setAppearance(value))} />
                  <span className={"theme-preview theme-preview-" + value} aria-hidden="true">
                    <span className="theme-preview-bar">
                      <span className="theme-preview-dot" />
                      <span className="theme-preview-line" />
                    </span>
                  </span>
                  <span className="theme-card-meta">
                    <span className="theme-card-title">
                      <strong>{label}</strong>
                      {selected && <Check size={14} className="theme-check" aria-hidden="true" />}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {showOpacity && (
        <>
          <h2 className={"preferences-section-label" + (visibleThemes.length > 0 ? "" : " preferences-section-label-first")}>{t("Opacity")}</h2>
          <div className="preference-card opacity-card">
            <div className="opacity-header">
              <label htmlFor="beam-ui-opacity" className="hotkey-row-title">{t("Launcher opacity")}</label>
              <div className="opacity-controls">
                <output htmlFor="beam-ui-opacity" className="opacity-value">{shownOpacity}%</output>
                <button
                  type="button"
                  className="hotkey-reset-button"
                  title={t("Reset to default opacity ({0}%)", DEFAULT_OPACITY)}
                  aria-label={t("Reset to default opacity")}
                  disabled={busy || shownOpacity === DEFAULT_OPACITY}
                  onClick={() => updateOpacity(DEFAULT_OPACITY, t("Reset opacity to {0}%", DEFAULT_OPACITY))}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="opacity-preview" aria-hidden="true">
              <div className="opacity-preview-shell">
                <span className="theme-preview-dot" />
                <span className="opacity-preview-text">{t("Search apps, files, and folders…")}</span>
                <span className="opacity-preview-badge">{shownOpacity}%</span>
              </div>
            </div>

            <div className="opacity-slider-wrap">
              <input
                id="beam-ui-opacity"
                type="range"
                className="opacity-slider"
                min={MIN_OPACITY}
                max={MAX_OPACITY}
                step={1}
                value={shownOpacity}
                disabled={busy}
                onChange={(event) => updateOpacity(Number(event.target.value))}
              />
              <div className="opacity-scale" aria-hidden="true">
                <span>{t("Translucent (")}{MIN_OPACITY}%)</span>
                <span>{t("Default (")}{DEFAULT_OPACITY}%)</span>
                <span>{t("Solid (")}{MAX_OPACITY}%)</span>
              </div>
            </div>
          </div>
        </>
      )}
      {error && <p className="preferences-error" role="alert">{error}</p>}
    </>
  );
}
