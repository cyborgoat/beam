import { t, locale } from "../i18n.ts";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, CircleAlert, LoaderCircle, Plus, RefreshCw, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { commands, type IndexStatus, type SearchFilters } from "../bindings";
import { SearchFolders } from "../SearchFolders";
import { searchFolderRows } from "../displayPath";
import { initialIndexStatus } from "../search-client";
import { errorMessage } from "../preferences-client";
import { Switch } from "../ui/controls";
import type { FilterKey, searchSettings } from "../settingsSearch";

export function IndexingPreferences({ matches, clearSearch }: {
  matches: ReturnType<typeof searchSettings>["indexing"];
  clearSearch: () => void;
}) {
  const resultTypes = useRef<HTMLHeadingElement>(null);
  const [index, setIndex] = useState(initialIndexStatus);
  const [extensionDraft, setExtensionDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let version = 0;
    const update = () => {
      const request = ++version;
      void commands.indexStatus().then((status) => {
        if (active && request === version) setIndex(status);
      }).catch((reason: unknown) => {
        if (active) setError(errorMessage(reason));
      });
    };
    const subscription = listen("launcher://index-updated", update);
    void subscription.then(() => { if (active) update(); }).catch((reason: unknown) => {
      if (active) setError(errorMessage(reason));
    });
    return () => {
      active = false;
      void subscription.then((stop) => stop()).catch(() => {});
    };
  }, []);

  async function updateIndex(operation: () => Promise<IndexStatus | null | void>, onError: (message: string) => void = setError) {
    setBusy(true);
    setError("");
    try {
      const status = await operation();
      setIndex(status ?? await commands.indexStatus());
      return true;
    } catch (reason) {
      onError(errorMessage(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function saveFilters(next: SearchFilters) {
    return updateIndex(() => commands.setSearchFilters(next));
  }

  function toggleFilter(key: FilterKey | "search_all_files", checked: boolean) {
    void saveFilters({ ...index.filters, [key]: checked });
  }

  function addCustomExtensions(event: FormEvent) {
    event.preventDefault();
    const raw = extensionDraft.trim();
    if (!raw || busy) return;
    setExtensionDraft("");
    void saveFilters({
      ...index.filters,
      custom_extensions: [...index.filters.custom_extensions, raw],
    });
  }

  function removeCustomExtension(extension: string) {
    void saveFilters({
      ...index.filters,
      custom_extensions: index.filters.custom_extensions.filter((item) => item !== extension),
    });
  }

  const statusTone = (error || index.error) ? "error" : index.indexing ? "indexing" : "ready";
  const StatusIcon = statusTone === "error" ? CircleAlert : statusTone === "indexing" ? LoaderCircle : Check;
  const statusLabel = statusTone === "error" ? t("Attention needed")
    : statusTone === "indexing" ? t("Indexing…")
    : t("Index ready");
  const allFiles = index.filters.search_all_files;
  const folders = searchFolderRows(index.roots, index.filters.applications ? index.application_roots : [], index.custom_application_roots);
  const { showOverview, visibleFilters, showCustomExt, showAllFiles, showFolders, showResultTypes } = matches;

  return (
    <>
      <header className="preferences-header">
        <h1>{t("Search Scope")}</h1>
      </header>

      {showOverview && (
        <div className="preference-card index-overview">
          <div className="index-overview-top">
            <span className="status-pill" role="status">
              <StatusIcon size={13} className={statusTone === "indexing" ? "spin" : undefined} aria-hidden />
              {statusLabel}
            </span>
            <div className="index-overview-actions">
              <button className="toolbar-button" disabled={busy || index.indexing} onClick={() => void updateIndex(commands.refreshIndex)}>
                <RefreshCw size={13} className={index.indexing ? "spin" : undefined} aria-hidden="true" />
                {index.indexing ? t("Indexing…") : t("Refresh")}
              </button>
            </div>
          </div>

          <dl className="index-stats">
            <div>
              <dd>{folders.length.toLocaleString(locale)}</dd>
              <dt>{folders.length === 1 ? t("Search folder") : t("Search folders")}</dt>
            </div>
            <div>
              <dd>{index.app_count.toLocaleString(locale)}</dd>
              <dt>{index.app_count === 1 ? t("App") : t("Apps")}</dt>
            </div>
            <div>
              <dd>{index.file_count.toLocaleString(locale)}</dd>
              <dt>{t("Files & folders")}</dt>
            </div>
          </dl>
        </div>
      )}

      {(error || index.error) && <p className="preferences-error" role="alert">{error || index.error}</p>}

      {showFolders && <SearchFolders index={index} folders={folders} busy={busy} update={updateIndex} showTypes={() => {
        clearSearch();
        requestAnimationFrame(() => {
          resultTypes.current?.focus();
          resultTypes.current?.scrollIntoView({ block: "start" });
        });
      }} />}

      {showResultTypes && (
        <>
          <h2 ref={resultTypes} tabIndex={-1} className={"preferences-section-label" + (showOverview || showFolders ? "" : " preferences-section-label-first")}>{t("Result Types")}</h2>
          <div className="preference-card filters-card">
            {visibleFilters.length > 0 && (
              <div className="filter-grid">
                {visibleFilters.map(({ key, label, fileExtension }) => {
                  const dimmed = Boolean(fileExtension && allFiles);
                  const checked = dimmed ? true : index.filters[key];
                  return (
                    <label key={key} className={"filter-option" + (dimmed ? " is-dimmed" : "")}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={busy || dimmed}
                        onChange={(event) => toggleFilter(key, event.target.checked)}
                      />
                      <span>
                        <strong>{label}</strong>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {showCustomExt && (
              <div className={"custom-ext-section" + (allFiles ? " is-dimmed" : "") + (visibleFilters.length > 0 ? "" : " is-first")}>
                <div className="custom-ext-header">
                  <strong>{t("Custom file types")}</strong>
                </div>
                {index.filters.custom_extensions.length > 0 && (
                  <div className="custom-ext-chips">
                    {index.filters.custom_extensions.map((ext) => (
                      <span key={ext} className="custom-ext-chip">
                        .{ext}
                        <button
                          type="button"
                          disabled={busy || allFiles}
                          aria-label={t("Remove .") + ext}
                          onClick={() => removeCustomExtension(ext)}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <form className="custom-ext-form" onSubmit={addCustomExtensions}>
                  <input
                    type="text"
                    value={extensionDraft}
                    disabled={busy || allFiles}
                    placeholder={t("Add extensions, e.g. sketch, blend")}
                    aria-label={t("Custom file extensions")}
                    onChange={(event) => setExtensionDraft(event.target.value)}
                  />
                  <button className="toolbar-button" type="submit" disabled={busy || allFiles || !extensionDraft.trim()}>
                    <Plus size={13} aria-hidden="true" /> {t("Add")} </button>
                </form>
              </div>
            )}

            {showAllFiles && (
              <div className={"toggle-row" + ((visibleFilters.length > 0 || showCustomExt) ? "" : " is-first")}>
                <span className="hotkey-row-title">{t("Search all file types")}</span>
                <Switch aria-label={t("Search all file types")} checked={allFiles} disabled={busy}
                  onCheckedChange={(checked) => toggleFilter("search_all_files", checked)} />
              </div>
            )}
          </div>
        </>
      )}

    </>
  );
}
