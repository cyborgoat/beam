import { parseTags } from "@beam/plugin-sdk";
import { formatBytes } from "../formatBytes";
import type { ActionItem, DetailView, FormField, FormView, ListItem, ListView } from "@beam/plugin-sdk";
import { Check, ExternalLink, FolderOpen, Link2, Paperclip, Plus, X } from "lucide-react";
import { IconPicker } from "../IconPicker";
import { Select } from "../ui/controls";
import { PluginIcon, resolveIconGlyph } from "../PluginIcon";
import { lazy, Suspense, Fragment, useState, type RefObject } from "react";

const RichBody = lazy(() => import("./RichBody"));

function InlineAction({ action, run }: { action: ActionItem; run: (action: ActionItem) => void }) {
  const Icon = action.icon && resolveIconGlyph(action.icon);
  return <button type="button" className={Icon ? "icon-button" : "text-button"}
    title={action.label} aria-label={action.label} onDoubleClick={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation();
      if (event.detail <= 1) run(action);
    }}>
    {Icon ? <Icon size={15} /> : action.label}
  </button>;
}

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
      {Icon && <Icon size={14} />}
    </span>
  );

  if (!leading.actionId) return <span className="ext-leading">{mark}</span>;

  const label = leading.label ?? (leading.kind === "icon" ? item.title : `Completion for ${item.title}`);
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

export function ListBody({
  view,
  selectedIndex,
  onSelect,
  onAction,
}: {
  view: ListView;
  selectedIndex: number;
  onSelect: (id: string) => void;
  onAction: (action: ActionItem, itemId?: string) => void;
}) {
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
              {view.header.secondarySubtitle && <p>{view.header.secondarySubtitle}</p>}
            </div>
          )}
        </div>
      )}

      {view.sections.length > 0 ? (
        <ul className="results ext-list" aria-label={view.title ?? "Items"}>
          {view.sections.map((section) => (
            <Fragment key={section.id}>
              <li role="presentation" className="result-group-label ext-section-label">
                <span>{section.title}</span>
                {section.subtitle && <span className="ext-section-sub">{section.subtitle}</span>}
              </li>
              {section.items.map((item) => {
                const pos = cursor++;
                const isSelected = pos === selectedIndex;
                return (
                  <li
                    key={item.id}
                    id={`beam-ext-option-${pos}`}
                    aria-current={isSelected || undefined}
                    className={"result ext-row" + (item.completed ? " is-completed" : "")}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onSelect(item.id)}
                    onDoubleClick={() => {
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
                    {item.trailingAction && <InlineAction action={item.trailingAction}
                      run={action => onAction(action, item.id)} />}
                  </li>
                );
              })}
            </Fragment>
          ))}
        </ul>
      ) : (
        <div className="empty-state ext-empty">
          <p role="status">{view.emptyState?.title ?? "Nothing here yet"}</p>
          {view.emptyState?.description && (
            <span className="ext-empty-desc">{view.emptyState.description}</span>
          )}
          {view.emptyState?.action && (
            <button type="button" className="text-button" onClick={() => onAction(view.emptyState!.action!)}>
              <Plus size={14} /> {view.emptyState.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ColorField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  const channels = [1, 3, 5].map(i => Number.parseInt(value.slice(i, i + 2), 16));
  const [empty, setEmpty] = useState<number>();
  function change(index: number, number: number) {
    const next = [...channels];
    next[index] = Math.max(0, Math.min(255, Math.round(number)));
    setEmpty(undefined);
    onChange("#" + next.map(channel => channel.toString(16).padStart(2, "0")).join(""));
  }
  return <fieldset className="ext-color-field">
    <legend>{label}</legend>
    <div className="ext-color-swatch" style={{ backgroundColor: value }}>
      <span>{value}</span>
    </div>
    {["Red", "Green", "Blue"].map((name, i) => <div key={name} className="ext-channel" data-channel={i}>
      <span>{name}</span>
      <input type="range" min={0} max={255} value={channels[i]} aria-label={name}
        onChange={event => change(i, event.target.valueAsNumber)} />
      <input type="number" min={0} max={255} step={1} aria-label={name + " value"}
        value={empty === i ? "" : channels[i]}
        onBlur={() => setEmpty(undefined)}
        onChange={event => event.target.value === "" ? setEmpty(i) : change(i, event.target.valueAsNumber)} />
    </div>)}
  </fieldset>;
}

export function FormBody({
  view,
  acknowledgedEvent,
  firstInputRef,
  urlDrafts,
  onUrlDraftChange,
  onFieldChange: sendFieldChange,
  onAction,
  onSubmit,
}: {
  view: FormView;
  acknowledgedEvent: number;
  firstInputRef: RefObject<HTMLInputElement | null>;
  urlDrafts: Record<string, string>;
  onUrlDraftChange: (fieldId: string, value: string) => void;
  onFieldChange: (fieldId: string, value: string) => number | undefined;
  onAction: (action: ActionItem) => void;
  onSubmit: () => void;
}) {
  let boundAutoFocus = false;
  const [edits, setEdits] = useState<Record<string, { eventId: number; value: string }>>({});

  function onFieldChange(id: string, value: string) {
    const eventId = sendFieldChange(id, value);
    if (eventId !== undefined) setEdits((current) => ({ ...current, [id]: { eventId, value } }));
  }

  function fieldValue(field: FormField) {
    const edit = edits[field.id];
    return edit && edit.eventId > acknowledgedEvent ? edit.value : "value" in field ? field.value : "";
  }

  const documentForm = view.layout === "document";
  const title = view.layout && view.fields.find(field => field.kind === "text");
  const body = view.layout && view.fields.find(field => field.kind === "textarea");
  const destination = documentForm && view.fields.find(field => field.kind === "select");
  const words = documentForm && body ? fieldValue(body).match(/\S+/g)?.length ?? 0 : 0;

  function renderField(field: FormField) {
    const fieldError = view.errors?.[field.id];
    const value = fieldValue(field);
    switch (field.kind) {
      case "color":
        return <ColorField key={field.id} label={field.label} value={value}
          onChange={next => onFieldChange(field.id, next)} />;
      case "tags":
        return <TagField key={field.id} field={field} value={value} error={fieldError}
          onChange={next => onFieldChange(field.id, next)} />;
      case "text": {
        const useRefForFocus = !boundAutoFocus && (field.autoFocus ?? (!title || field === title));
        if (useRefForFocus) boundAutoFocus = true;
        return (
          <div key={field.id} className="ext-field" data-title={field === title || undefined}>
            <label className={field === title ? "sr-only" : undefined} htmlFor={`ext-field-${field.id}`}>{field.label}</label>
            <input
              ref={useRefForFocus ? firstInputRef : undefined}
              id={`ext-field-${field.id}`}
              type="text"
              className="ext-input"
              required={field.required}
              list={field.suggestions?.length ? `ext-suggestions-${field.id}` : undefined}
              onKeyDown={event => {
                if (field !== title || !body || event.key !== "Enter" || event.nativeEvent.isComposing ||
                    event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                event.currentTarget.form?.querySelector("textarea")?.focus();
              }}
              maxLength={field.maxLength}
              placeholder={field.placeholder}
              value={value}
              onChange={(event) => onFieldChange(field.id, event.target.value)}
            />
            {!!field.suggestions?.length && <datalist id={`ext-suggestions-${field.id}`}>
              {field.suggestions.map(item => <option key={item} value={item}/>)}
            </datalist>}
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );
      }

      case "textarea":
        return (
          <div key={field.id} className="ext-field" data-body={field === body || undefined}>
            <label className={field === body ? "sr-only" : undefined} htmlFor={`ext-field-${field.id}`}>{field.label}</label>
            <textarea
              id={`ext-field-${field.id}`}
              className="ext-textarea"
              rows={field.rows ?? 3}
              maxLength={field.maxLength}
              placeholder={field.placeholder}
              value={value}
              onChange={(event) => onFieldChange(field.id, event.target.value)}
            />
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );

      case "select":
        if (field === destination) {
          const options = new Map(field.options.map(item => [item.value, item]));
          const optionLabel = (v: string) => {
            const option = options.get(v);
            const Icon = option?.icon && resolveIconGlyph(option.icon);
            return <span className="ext-document-option">
              {Icon && <Icon size={14} aria-hidden="true"/>}
              <span>{option?.label ?? v}</span>
            </span>;
          };
          return <div className="ext-document-destination" key={field.id} data-field-focus={field.autoFocus || undefined}>
            {field.options.length === 1 ? optionLabel(value) :
              <Select label={field.label} value={value} options={Array.from(options.keys())}
                onChange={v => onFieldChange(field.id, v)} renderOption={optionLabel}/>}
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>;
        }
        return (
          <div key={field.id} className="ext-field">
            <label htmlFor={`ext-field-${field.id}`}>{field.label}</label>
            {field.style === "icons" ? (
              <IconPicker
                label={field.label}
                options={field.options}
                value={value}
                onChange={(v) => onFieldChange(field.id, v)}
              />
            ) : field.style === "segmented" ? (
              <div className="ext-segmented" role="radiogroup" aria-label={field.label}>
                {field.options.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={value === opt.value}
                    className={"ext-segment" + (value === opt.value ? " is-selected" : "")}
                    onClick={() => onFieldChange(field.id, opt.value)}
                  >
                    {opt.icon && <PluginIcon icon={opt.icon} />}
                    {opt.color && <span className={`ext-dot ext-color-${opt.color}`} aria-hidden="true" />}
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            ) : field.options.some((opt) => opt.icon) ? (
              <Select
                label={field.label}
                options={field.options.map((o) => o.value)}
                value={value}
                onChange={(v) => onFieldChange(field.id, v)}
                renderOption={(v) => {
                  const opt = field.options.find((o) => o.value === v);
                  return (
                    <span className="icon-option">
                      {opt?.icon && <PluginIcon icon={opt.icon} />}
                      {opt?.label ?? v}
                    </span>
                  );
                }}
              />
            ) : (
              <select
                id={`ext-field-${field.id}`}
                className="ext-select"
                value={value}
                onChange={(event) => onFieldChange(field.id, event.target.value)}
              >
                {field.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );

      case "date":
        return (
          <div key={field.id} className="ext-field">
            <label htmlFor={`ext-field-${field.id}`}>{field.label}</label>
            <div className="ext-date-row">
              <input
                id={`ext-field-${field.id}`}
                type="date"
                className="ext-input ext-date-input"
                value={value}
                onChange={(event) => onFieldChange(field.id, event.target.value)}
              />
              {field.presets && (
                <div className="ext-presets">
                  {field.presets.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className={"ext-preset" + (value === preset.value ? " is-selected" : "")}
                      onClick={() => onFieldChange(field.id, preset.value)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );

      case "files":
        return (
          <div key={field.id} className="ext-field">
            <div className="ext-field-header">
              <label>{field.label}</label>
              <button
                type="button"
                className="toolbar-button ext-attach-btn"
                onClick={() => onAction({ id: field.addActionId, label: "Add Files" })}
              >
                <Paperclip size={13} /> Add Files…
              </button>
            </div>
            {field.files.length > 0 && (
              <div className="ext-attachments">
                {field.files.map((file) => (
                  <div key={file.id} className="ext-attachment-chip">
                    <Paperclip size={12} aria-hidden="true" />
                    <button
                      type="button"
                      className="ext-attachment-name"
                      title={file.name}
                      onClick={() =>
                        field.openActionId &&
                        onAction({
                          id: field.openActionId,
                          label: "Open",
                          payload: { fileId: file.id },
                        })
                      }
                    >
                      {file.name}
                    </button>
                    <span className="ext-attachment-size">{formatBytes(file.sizeBytes)}</span>
                    <button
                      type="button"
                      className="ext-attachment-remove"
                      aria-label={`Remove ${file.name}`}
                      onClick={() =>
                        onAction({
                          id: field.removeActionId,
                          label: "Remove",
                          payload: { fileId: file.id },
                        })
                      }
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );

      case "urls": {
        const draft = urlDrafts[field.id] ?? "";
        const submitUrl = () => {
          if (!draft.trim()) return;
          onAction({ id: field.addActionId, label: "Add Link", payload: { url: draft.trim() } });
          onUrlDraftChange(field.id, "");
        };
        return (
          <div key={field.id} className="ext-field">
            <label htmlFor={`ext-field-${field.id}`}>{field.label}</label>
            <div className="ext-url-input-row">
              <input
                id={`ext-field-${field.id}`}
                type="text"
                className="ext-input"
                placeholder={field.placeholder ?? "https://example.com"}
                value={draft}
                onChange={(event) => onUrlDraftChange(field.id, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
                    event.preventDefault();
                    submitUrl();
                  }
                }}
              />
              <button
                type="button"
                className="toolbar-button ext-attach-btn"
                disabled={!draft.trim()}
                onClick={submitUrl}
              >
                <Plus size={13} /> Add
              </button>
            </div>
            {field.urls.length > 0 && (
              <div className="ext-attachments">
                {field.urls.map((link) => (
                  <div key={link.id} className="ext-attachment-chip">
                    <Link2 size={12} aria-hidden="true" />
                    <button
                      type="button"
                      className="ext-attachment-name"
                      title={link.url}
                      onClick={() =>
                        field.openActionId &&
                        onAction({
                          id: field.openActionId,
                          label: "Open",
                          payload: { url: link.url },
                        })
                      }
                    >
                      {link.label || link.url}
                    </button>
                    <button
                      type="button"
                      className="ext-attachment-remove"
                      aria-label={`Remove ${link.label || link.url}`}
                      onClick={() =>
                        onAction({
                          id: field.removeActionId,
                          label: "Remove",
                          payload: { urlId: link.id },
                        })
                      }
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );
      }
    }
  }

  return (
    <form
      className="ext-scroll ext-form" data-editor={view.editor || undefined} data-layout={view.layout}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {view.notice && <div role="status" className="ext-editor-notice">{view.notice}</div>}
      {!documentForm && view.toolbar && <div className="ext-editor-tools">{view.toolbar.map(action =>
        <button key={action.id} type="button" className="text-button" onClick={() => onAction(action)}>{action.label}</button>
      )}</div>}
      {view.layout === "composer" && title && body ? <>
        {renderField(title)}
        {renderField(body)}
        <div className="ext-composer-options">
          {view.fields.filter(field => field !== title && field !== body).map(renderField)}
        </div>
      </> : view.fields.map(field => field === destination ? null : renderField(field))}
      {!!view.outputs?.length && <div className="ext-outputs">
        {view.outputs.map(({label, value, action, highlighted}) =>
          <div key={label} data-highlighted={highlighted || undefined}>
            <span>{label}</span><code>{value}</code>
            {action && <InlineAction action={action} run={onAction} />}
          </div>
        )}
      </div>}
      {documentForm && <div className="ext-document-status">
        {destination && renderField(destination)}
        {body && <span>{body.label} · {words} {words === 1 ? "word" : "words"}</span>}
      </div>}
    </form>
  );
}

export function DetailBody({
  view,
  openLink,
  onAction,
}: {
  view: DetailView;
  openLink?: (url: string) => void;
  onAction: (action: ActionItem) => void;
}) {
  return (
    <div className="ext-scroll ext-detail">
      <div className="ext-detail-meta" data-style={view.metadataStyle}>
        {view.metadata.map((item) => (
          <div key={item.label} className="ext-detail-meta-item">
            <span className="ext-detail-meta-label">{item.label}</span>
            <strong className={item.color ? `ext-text-${item.color}` : undefined}>{item.value}</strong>
          </div>
        ))}
      </div>

      {view.status ? (
        <p role={view.status.kind === "error" ? "alert" : "status"}>{view.status.message}</p>
      ) : (
        view.body &&
        (view.bodyFormat === "markdown" || view.bodyFormat === "code" ? (
          view.body.length > 262144 || new TextEncoder().encode(view.body).length > 262144 ? (
            <p role="alert">Content exceeds 256 KiB. Open a smaller section.</p>
          ) : (
            <Suspense fallback={<p role="status">Loading…</p>}>
              <RichBody view={view} openLink={openLink} />
            </Suspense>
          )
        ) : (
          <div className="ext-detail-body">{view.body}</div>
        ))
      )}

      {view.attachments && view.attachments.length > 0 && (
        <div className="ext-detail-attachments">
          <div className="ext-section-label">Attachments ({view.attachments.length})</div>
          {view.attachments.map((att) => (
            <div key={att.id} className="ext-detail-attachment-row">
              {att.kind === "url" ? (
                <Link2 size={14} aria-hidden="true" />
              ) : (
                <Paperclip size={14} aria-hidden="true" />
              )}
              <div className="ext-detail-attachment-info">
                <strong>{att.name}</strong>
                {att.meta && <span>{att.meta}</span>}
              </div>
              <div className="ext-detail-attachment-actions">
                <button
                  type="button"
                  className="toolbar-button"
                  onClick={() =>
                    onAction({
                      id: att.openActionId,
                      label: "Open",
                      payload:
                        att.kind === "url"
                          ? { attachmentId: att.id, url: att.meta }
                          : { attachmentId: att.id, fileId: att.id },
                    })
                  }
                >
                  <ExternalLink size={12} /> Open
                </button>
                {att.revealActionId && (
                  <button
                    type="button"
                    className="toolbar-button"
                    onClick={() =>
                      onAction({
                        id: att.revealActionId!,
                        label: "Reveal",
                        payload: { attachmentId: att.id, fileId: att.id },
                      })
                    }
                  >
                    <FolderOpen size={12} /> Reveal
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TagField({ field, value, onChange, error }: {
  field: Extract<FormField, { kind: "tags" }>;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const split = value.lastIndexOf(",") + 1;
  const tags = parseTags(value.slice(0, split));
  const draft = value.slice(split);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const suggestions = (field.suggestions ?? []).filter(item =>
    item.toLowerCase().includes(draft.trim().replace(/^#/, "").toLowerCase()) &&
    !tags.some(tag => tag.toLowerCase() === item.toLowerCase())).slice(0, 5);
  function update(next: string[], input = "") {
    setActive(-1);
    onChange((next.length ? next.join(",") + "," : "") + input);
  }
  function commit(input: string) {
    update(parseTags([...tags, input].join(",")));
  }
  const id = "ext-field-" + field.id;
  return (
    <div className="ext-tags">
      <label htmlFor={id}>{field.label}</label>
      <div className="ext-tag-values">
        {tags.map((tag, index) =>
          <button type="button" className="ext-chip ext-chip-blue" key={tag} aria-label={"Remove " + tag}
            title={tag} onMouseDown={e => e.preventDefault()} onClick={() => update(tags.filter((_, i) => i !== index), draft)}>
            <span>{tag}</span><X size={11} />
          </button>)}
        <input id={id} value={draft} data-field-focus={field.autoFocus || undefined}
          autoComplete="off" placeholder={field.placeholder ?? "Add tag…"}
          onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); if (draft) commit(draft); }}
          onChange={e => update(tags, e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              commit(suggestions[active] ?? draft);
            } else if (e.key === "Backspace" && !draft && tags.length) {
              e.preventDefault();
              update(tags.slice(0, -1));
            } else if (suggestions.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setActive((active + (e.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length);
            }
          }} />
        {focused && suggestions.length > 0 && <div className="ext-tag-suggestions">
          {suggestions.map((suggestion, i) =>
            <button type="button" className="ext-chip" key={suggestion} data-active={i === active}
              title={suggestion} onMouseDown={e => e.preventDefault()} onClick={() => commit(suggestion)}>
              <Plus size={11}/><span>{suggestion}</span>
            </button>)}
        </div>}
        {error && <span className="ext-field-error">{error}</span>}
      </div>
    </div>
  );
}
