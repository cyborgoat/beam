import { t } from "../../i18n.ts";
import type { RowModifiers } from "../batchSelection";
import { Fragment, type ReactNode } from "react";
import type { ActionItem, ListItem, ListSection, ListView } from "@beam/plugin-sdk";
import { Check, ChevronRight, Plus } from "lucide-react";
import { sectionItems } from "./calendarRows";
import { PluginIcon, resolveIconGlyph } from "../../PluginIcon";
import { InlineAction } from "../components/InlineAction";

function ListIndicator({
  item,
  selected,
  onActivate,
}: {
  item: ListItem;
  selected: boolean;
  onActivate: () => void;
}) {
  const { leading } = item;
  if (!leading) return null;
  const Icon = leading.kind === "icon" ? resolveIconGlyph(leading.icon) : undefined;
  const mark = (
    <span
      className={`ext-leading-mark ext-leading-${leading.kind} ext-color-${leading.color ?? "muted"}`}
      data-checked={leading.checked || undefined}
      aria-hidden="true"
    >
      {leading.kind === "check" && leading.checked !== false && <Check size={12} strokeWidth={2.5} />}
      {Icon && (leading.icon?.startsWith("upload:") ? <PluginIcon icon={leading.icon} custom /> : <Icon size={14} />)}
    </span>
  );

  if (!leading.actionId) return <span className="ext-leading">{mark}</span>;

  const label = leading.label ?? (leading.kind === "icon" ? item.title : t("Completion for {0}", item.title));
  return (
    <button
      type="button"
      tabIndex={selected ? 0 : -1}
      className="ext-leading"
      aria-label={label}
      aria-pressed={leading.checked}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        if (event.detail <= 1) onActivate();
      }}
    >
      {mark}
    </button>
  );
}

function SectionHeading({ section, run }: { section: ListSection; run: (action: ActionItem) => void }) {
  const { disclosure, title, subtitle } = section;
  const action = disclosure?.expanded && disclosure.action;
  return <li role="presentation" className="result-group-label ext-section-label">
    {disclosure ? (
      <button type="button" className="ext-section-toggle" aria-expanded={disclosure.expanded}
        onClick={() => run({ id: disclosure.toggleActionId, label: title })}>
        <ChevronRight size={13} aria-hidden="true" />
        {title} <span className="ext-section-sub">{section.items.length}</span>
      </button>
    ) : <span>{title}</span>}
    {subtitle && <span className="ext-section-sub">{subtitle}</span>}
    {action && <button type="button" className="ext-section-action"
      data-destructive={action.style === "destructive" || undefined} onClick={() => run(action)}>
      {action.label}
    </button>}
  </li>;
}

export function ListBody({
  view, changedIds, selectedIds,
  selectedIndex,
  onSelect,
  onAction,
  settings,
}: {
  view: ListView;
  changedIds?: ReadonlySet<string>;
  selectedIds?: ReadonlySet<string>;
  selectedIndex: number;
  onSelect: (id: string, keys?: RowModifiers) => void;
  onAction: (action: ActionItem, itemId?: string) => void;
  settings?: {
    renderRowMenu?: (item: ListItem) => ReactNode;
  };
}) {
  const EmptyIcon = view.emptyState?.icon && resolveIconGlyph(view.emptyState.icon);
  const EmptyAction = view.emptyState?.action?.icon ? resolveIconGlyph(view.emptyState.action.icon) : Plus;
  let cursor = 0;
  return (
    <div className="ext-scroll">
      {view.header && (
        <div className="ext-summary">
          <div className="ext-summary-primary">
            <h2>{view.header.title}</h2>
            {view.header.subtitle && <p>{view.header.subtitle}</p>}
          </div>
          {(view.header.secondaryTitle || view.header.secondarySubtitle) && (
            <div className="ext-summary-secondary">
              {view.header.secondaryTitle && <span>{view.header.secondaryTitle}</span>}
              {view.header.secondarySubtitle && <p title={view.header.secondarySubtitle}>{view.header.secondarySubtitle}</p>}
            </div>
          )}
        </div>
      )}

      {view.sections.length > 0 ? (
        <ul className="results ext-list" aria-label={view.title ?? t("Items")}
          role={selectedIds ? "listbox" : undefined} aria-multiselectable={selectedIds ? true : undefined}>
          {view.sections.map((section) => (
            <Fragment key={section.id}>
              {(!settings || view.sections.length > 1 || section.title !== view.title || section.subtitle || section.disclosure) &&
                <SectionHeading section={section} run={onAction} />}
              {sectionItems(section).map((item) => {
                const pos = cursor++;
                const isSelected = pos === selectedIndex;
                return (
                  <li
                    key={item.id} data-list-id={item.id} data-changed={changedIds?.has(item.id) || undefined}
                    id={`beam-ext-option-${pos}`}
                    aria-current={isSelected || undefined}
                    role={selectedIds ? "option" : undefined} aria-selected={selectedIds?.has(item.id)}
                    className={"result ext-row" + (item.completed ? " is-completed" : "")}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={event => onSelect(item.id, event)}
                    onDoubleClick={event => {
                      if (event.shiftKey || event.ctrlKey || event.metaKey) return;
                      const action = item.openAction ?? item.primaryAction ?? item.actions?.[0];
                      if (action) onAction(action, item.id);
                    }}
                  >
                    <ListIndicator
                      item={item}
                      selected={isSelected}
                      onActivate={() => {
                        const leading = item.leading;
                        if (!leading?.actionId) return;
                        const action =
                          item.actions?.find(({ id }) => id === leading.actionId) ??
                          (item.primaryAction?.id === leading.actionId ? item.primaryAction : undefined);
                        onSelect(item.id);
                        onAction(
                          {
                            ...action,
                            id: leading.actionId,
                            label: action?.label ?? leading.label ?? item.title,
                            payload: leading.payload ?? action?.payload,
                          },
                          item.id,
                        );
                      }}
                    />

                    <span className="item-text ext-row-main">
                      <strong title={item.title}>{item.title}</strong>
                      {item.subtitle && <span title={item.subtitle}>{item.subtitle}</span>}
                    </span>

                    {item.meta && (
                      <span className={`ext-meta ext-text-${item.metaColor ?? "muted"}`}>{item.meta}</span>
                    )}

                    {item.accessories && item.accessories.length > 0 && (
                      <span className="ext-accessories">
                        {item.accessories.map((acc, idx) => {
                          const Icon = acc.icon ? resolveIconGlyph(acc.icon) : null;
                          return (
                            <span
                              key={idx}
                              className={`ext-chip ext-chip-${acc.color ?? "muted"}`}
                              title={acc.tooltip ?? acc.text}
                            >
                              {Icon && <Icon size={11} aria-hidden="true" />}
                              {acc.text && <span>{acc.text}</span>}
                            </span>
                          );
                        })}
                      </span>
                    )}
                    {settings?.renderRowMenu ? settings.renderRowMenu(item) : item.trailingAction && <InlineAction action={item.trailingAction}
                      run={action => onAction(action, item.id)} />}
                  </li>
                );
              })}
            </Fragment>
          ))}
        </ul>
      ) : (
        <div className="empty-state ext-empty">
          {EmptyIcon && <EmptyIcon size={24} strokeWidth={1.6} aria-hidden="true" />}
          <p role="status">{view.emptyState?.title ?? t("Nothing here yet")}</p>
          {view.emptyState?.description && (
            <span className="ext-empty-desc">{view.emptyState.description}</span>
          )}
          {view.emptyState?.action && !(settings && view.headerActions?.some(a => a.id === view.emptyState?.action?.id)) && (
            <button type="button" className="text-button" onClick={() => onAction(view.emptyState!.action!)}>
              <EmptyAction size={14} /> {view.emptyState.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
