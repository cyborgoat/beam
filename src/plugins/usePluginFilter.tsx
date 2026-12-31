import { t } from "../i18n.ts";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FilterOption, PluginView } from "@beam/plugin-sdk";
import { Check } from "lucide-react";
import { resolveIconGlyph } from "../PluginIcon";
import { ignoreKey, type LauncherKey } from "../useLauncherFocus";
import { isEmptyBackspace } from "../shortcuts";
import type { Dispatch } from "./components/ViewTools";

export function usePluginFilter(view: PluginView | null, dispatch: Dispatch, closeActions: () => void,
  clearSelection: () => void, trackListChange: (eventId?: number) => void) {
  const [filterId, setFilterId] = useState<string>();
  const [filterQuery, setFilterQuery] = useState("");
  const [filterActiveIndex, setFilterActiveIndex] = useState(0);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const shortcutTrigger = useRef<HTMLButtonElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const list = view?.kind === "list" ? view : undefined;
  const mainFilter = view?.kind === "calendar" ? view.filter : list?.filter;
  const filters = list?.controls?.flatMap(c => c.kind === "filter" ? [c.filter] : []);
  const activeFilter = mainFilter?.id === filterId ? mainFilter : filters?.find(f => f.id === filterId);
  const filterOpen = !!activeFilter;

  // Close filter popover on outside click.
  useEffect(() => {
    if (!filterOpen) return;
    function onPointerDown(event: MouseEvent) {
      const targetNode = event.target as Node | null;
      if (
        filterPopoverRef.current &&
        targetNode &&
        !filterPopoverRef.current.contains(targetNode) &&
        !filterTriggerRef.current?.contains(targetNode)
      ) {
        setFilterId(undefined);
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [filterOpen]);

  const filterGroupsFiltered = useMemo(() => {
    if (!activeFilter) return [];
    const q = filterQuery.trim().toLowerCase();
    return activeFilter.groups
      .map((group) => ({
        ...group,
        options: q
          ? group.options.filter((opt) => opt.label.toLowerCase().includes(q))
          : group.options,
      }))
      .filter((group) => group.options.length > 0);
  }, [activeFilter, filterQuery]);

  const flatFilterOptions: FilterOption[] = useMemo(
    () => filterGroupsFiltered.flatMap((group) => group.options),
    [filterGroupsFiltered],
  );

  const safeFilterIndex = flatFilterOptions.length
    ? Math.min(filterActiveIndex, flatFilterOptions.length - 1)
    : 0;

  useLayoutEffect(() => {
    filterPopoverRef.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [safeFilterIndex, filterId, filterQuery]);

  function toggleFilter(id: string, button: HTMLButtonElement) {
    filterTriggerRef.current = button;
    closeActions();
    setFilterId(filterId === id ? undefined : id);
    setFilterQuery("");
    setFilterActiveIndex(0);
  }

  function selectFilterOption(option: FilterOption) {
    if (!activeFilter) return;
    clearSelection();
    const eventId = dispatch({
      type: "filter_change",
      filterId: activeFilter.id,
      value: option.value,
    });
    if (list) trackListChange(eventId);
    if (!option.value.startsWith("toggle:")) {
      setFilterId(undefined);
      setFilterQuery("");
    }
  }

  function handleFilterKeyDown(event: LauncherKey) {
    if (ignoreKey(event)) return;
    if (event.key === "Escape" || isEmptyBackspace(event, filterQuery)) {
      event.preventDefault();
      event.stopPropagation();
      setFilterId(undefined);
      return;
    }
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      event.stopPropagation();
      if (flatFilterOptions.length) {
        setFilterActiveIndex((i) => (i + 1) % flatFilterOptions.length);
      }
      return;
    }
    if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      event.stopPropagation();
      if (flatFilterOptions.length) {
        setFilterActiveIndex((i) => (i - 1 + flatFilterOptions.length) % flatFilterOptions.length);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const chosen = flatFilterOptions[safeFilterIndex];
      if (chosen && !event.repeat) selectFilterOption(chosen);
    }
  }

  const popover = activeFilter && (
    <div
      ref={filterPopoverRef}
      className="ext-filter-popover"
      role="dialog"
      aria-label={activeFilter.label} data-control={activeFilter !== mainFilter || undefined}
      data-first={activeFilter === filters?.[0] || undefined}
      onKeyDown={handleFilterKeyDown}
    >
      {activeFilter.searchable !== false && (
        <div className="ext-filter-search">
          <input
            ref={filterInputRef}
            type="text"
            value={filterQuery}
            placeholder={activeFilter.placeholder ?? t("Search…")}
            aria-label={t("Search ") + activeFilter.label}
            onChange={(event) => {
              setFilterQuery(event.target.value);
              setFilterActiveIndex(0);
            }}
          />
        </div>
      )}
      <div className="ext-filter-list" role="menu">
        {(() => {
          let cursor = 0;
          return filterGroupsFiltered.length > 0 ? (
            filterGroupsFiltered.map((group, gIdx) => (
              <Fragment key={group.title ?? `g-${gIdx}`}>
                {gIdx > 0 && <div className="ext-filter-divider" role="separator" />}
                {group.title && <div className="ext-filter-group-label">{group.title}</div>}
                {group.options.map((option) => {
                  const idx = cursor++;
                  const active = idx === safeFilterIndex;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role={option.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                      aria-checked={option.checked}
                      title={option.label}
                      className={"ext-filter-option" + (active ? " is-active" : "")}
                      onMouseEnter={() => setFilterActiveIndex(idx)}
                      onClick={() => selectFilterOption(option)}
                    >
                      {option.checked !== undefined && (
                        <span className={"ext-filter-check" + (option.checked ? " is-checked" : "")}>
                          {option.checked && <Check size={11} strokeWidth={2.5} />}
                        </span>
                      )}
                      {option.color ? (
                        <span
                          className={`ext-dot ext-color-${option.color}`}
                          aria-hidden="true"
                        />
                      ) : option.icon ? (
                        (() => {
                          const Icon = resolveIconGlyph(option.icon);
                          return <Icon size={14} className="ext-filter-icon" aria-hidden="true" />;
                        })()
                      ) : null}
                      <span className="ext-filter-option-label">{option.label}</span>
                      {option.count !== undefined && (
                        <span className="ext-filter-count">{option.count}</span>
                      )}
                    </button>
                  );
                })}
              </Fragment>
            ))
          ) : (
            <div className="action-panel-empty">{t("No matching filters")}</div>
          );
        })()}
      </div>
    </div>
  );
  return { mainFilter, activeFilter, filterOpen, filterId, filterQuery, filterInputRef,
    shortcutTrigger, shortcutFilter: mainFilter ?? filters?.[0],
    setFilterId, toggleFilter, handleFilterKeyDown, popover };
}
