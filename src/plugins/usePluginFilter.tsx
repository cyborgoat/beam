import { t } from "../i18n.ts";
import { Fragment, useLayoutEffect, useMemo, useRef } from "react";
import type { FilterOption, PluginView } from "@beam/plugin-sdk";
import { Check } from "lucide-react";
import { resolveIconGlyph } from "../PluginIcon";
import { ignoreKey, type LauncherKey } from "../useLauncherFocus";
import { isEmptyBackspace } from "../shortcuts";
import type { Dispatch } from "./components/ViewTools";
import { rowDirection, moveSelection } from "./navigation";

export type FilterState = { kind: "filter"; id: string; query: string; index: number };

export function usePluginFilter(view: PluginView | null, dispatch: Dispatch,
  state: FilterState | undefined, setFilter: (filter: FilterState | null) => void,
  clearSelection: () => void, trackListChange: (eventId?: number) => void) {
  const { id: filterId, query: filterQuery = "", index = 0 } = state ?? {};
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const shortcutTrigger = useRef<HTMLButtonElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const list = view?.kind === "list" ? view : undefined;
  const mainFilter = view?.kind === "calendar" ? view.filter : list?.filter;
  const filters = list?.controls?.flatMap(c => c.kind === "filter" ? [c.filter] : []);
  const activeFilter = mainFilter?.id === filterId ? mainFilter : filters?.find(f => f.id === filterId);
  const filterOpen = !!activeFilter;

  useLayoutEffect(() => {
    if (!filterOpen) {
      if (filterId !== undefined) setFilter(null);
      return;
    }
    function outside({ target }: MouseEvent) {
      if (target instanceof Node && !filterPopoverRef.current?.contains(target) &&
          !filterTriggerRef.current?.contains(target)) setFilter(null);
    }
    window.addEventListener("mousedown", outside);
    return () => window.removeEventListener("mousedown", outside);
  }, [filterOpen, filterId, setFilter]);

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

  const safeFilterIndex = Math.min(index, flatFilterOptions.length - 1);

  useLayoutEffect(() => {
    filterPopoverRef.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [safeFilterIndex, filterId, filterQuery]);

  function toggleFilter(id: string, button: HTMLButtonElement) {
    filterTriggerRef.current = button;
    setFilter(filterId === id ? null : { kind: "filter", id, query: "", index: 0 });
  }

  function selectFilterOption(option: FilterOption) {
    if (!activeFilter) return;
    clearSelection();
    const eventId = dispatch({ type: "filter_change", filterId: activeFilter.id, value: option.value });
    if (list) trackListChange(eventId);
    if (!option.value.startsWith("toggle:")) setFilter(null);
  }

  function handleFilterKeyDown(event: LauncherKey) {
    if (!state || ignoreKey(event)) return;
    const direction = rowDirection(event);
    const close = event.key === "Escape" || isEmptyBackspace(event, filterQuery);
    if (!close && !direction && event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    if (close) setFilter(null);
    else if (direction) {
      if (flatFilterOptions.length) setFilter({ ...state, index: moveSelection(safeFilterIndex, flatFilterOptions.length, direction) });
    } else if (!event.repeat && flatFilterOptions[safeFilterIndex]) selectFilterOption(flatFilterOptions[safeFilterIndex]);
  }

  let cursor = 0;
  const popover = state && activeFilter && (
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
            onChange={event => setFilter({ ...state, query: event.target.value, index: 0 })}
          />
        </div>
      )}
      <div className="ext-filter-list" role="menu">
        {!filterGroupsFiltered.length && <div className="action-panel-empty">{t("No matching filters")}</div>}
        {filterGroupsFiltered.map((group, gIdx) => (
          <Fragment key={group.title ?? `g-${gIdx}`}>
            {gIdx > 0 && <div className="ext-filter-divider" role="separator" />}
            {group.title && <div className="ext-filter-group-label">{group.title}</div>}
            {group.options.map(option => {
              const index = cursor++;
              const Icon = option.icon && resolveIconGlyph(option.icon);
              return (
                <button key={option.value} type="button" title={option.label}
                  role={option.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                  aria-checked={option.checked}
                  className={"ext-filter-option" + (index === safeFilterIndex ? " is-active" : "")}
                  onMouseEnter={() => setFilter({ ...state, index })}
                  onClick={() => selectFilterOption(option)}
                >
                  {option.checked !== undefined && (
                    <span className={"ext-filter-check" + (option.checked ? " is-checked" : "")}>
                      {option.checked && <Check size={11} strokeWidth={2.5} />}
                    </span>
                  )}
                  {option.color ? <span className={`ext-dot ext-color-${option.color}`} aria-hidden="true" />
                    : Icon && <Icon size={14} className="ext-filter-icon" aria-hidden="true" />}
                  <span className="ext-filter-option-label">{option.label}</span>
                  {option.count !== undefined && <span className="ext-filter-count">{option.count}</span>}
                </button>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
  return { mainFilter, activeFilter, filterId, filterQuery, filterInputRef,
    shortcutTrigger, shortcutFilter: mainFilter ?? filters?.[0],
    toggleFilter, handleFilterKeyDown, popover };
}
