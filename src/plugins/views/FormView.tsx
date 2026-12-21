import { parseTags } from "@beam/plugin-sdk";
import { formatBytes } from "../../formatBytes";
import type { ActionItem, FormField, FormView } from "@beam/plugin-sdk";
import { CalendarDays, Link2, Paperclip, Plus, X } from "lucide-react";
import { IconPicker } from "../../IconPicker";
import { Choices } from "../../ui/choices";
import { Select } from "../../ui/controls";
import { PluginIcon, resolveIconGlyph } from "../../PluginIcon";
import { useId, useState, type RefObject } from "react";
import { InlineAction } from "../components/InlineAction";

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
  const prefix = useId();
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
      case "checkbox":
      case "slider":
        return <div className="ext-field" key={field.id}>
          <label className="ext-field-header">
            {field.label}
            {field.kind === "checkbox"
              ? <input type="checkbox" checked={value === "true"}
                  onChange={e => onFieldChange(field.id, String(e.target.checked))} />
              : <span className="ext-slider"><input type="range" min={field.min} max={field.max}
                  value={value} step={field.step} onChange={e => onFieldChange(field.id, e.target.value)} />
                  <output>{value}</output></span>}
          </label>
          {fieldError && <span className="ext-field-error">{fieldError}</span>}
        </div>;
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
            <label className={field === title ? "sr-only" : undefined} htmlFor={`${prefix}-ext-field-${field.id}`}>{field.label}</label>
            <input
              ref={useRefForFocus ? firstInputRef : undefined}
              id={`${prefix}-ext-field-${field.id}`}
              type="text"
              className="ext-input"
              required={field.required}
              list={field.suggestions?.length ? `${prefix}-ext-suggestions-${field.id}` : undefined}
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
            {!!field.suggestions?.length && <datalist id={`${prefix}-ext-suggestions-${field.id}`}>
              {field.suggestions.map(item => <option key={item} value={item}/>)}
            </datalist>}
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );
      }

      case "textarea":
        return (
          <div key={field.id} className="ext-field" data-body={field === body || undefined}>
            <label className={field === body ? "sr-only" : undefined} htmlFor={`${prefix}-ext-field-${field.id}`}>{field.label}</label>
            <textarea
              id={`${prefix}-ext-field-${field.id}`}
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
            <label htmlFor={`${prefix}-ext-field-${field.id}`}>{field.label}</label>
            {field.style === "combobox" || field.style === "radio" ? (
              <Choices kind={field.style} label={field.label} options={field.options} value={value}
                onChange={next => onFieldChange(field.id, next)} />
            ) : field.style === "icons" ? (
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
            ) : field.style === "dropdown" || field.options.some(opt => opt.icon) ? (
              <Select
                id={`${prefix}-ext-field-${field.id}`}
                label={field.label}
                options={field.options.map((o) => o.value)}
                value={value}
                onChange={(v) => onFieldChange(field.id, v)}
                renderOption={(v) => {
                  const opt = field.options.find((o) => o.value === v);
                  return (
                    <span className="icon-option">
                      {opt?.icon && <PluginIcon icon={opt.icon} />}
                      {opt?.color && <span className={`ext-dot ext-color-${opt.color}`} aria-hidden="true" />}
                      <span>{opt?.label ?? v}</span>
                    </span>
                  );
                }}
              />
            ) : (
              <select
                id={`${prefix}-ext-field-${field.id}`}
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

      case "time":
      case "datetime":
      case "date":
        return (
          <div key={field.id} className="ext-field">
            <label htmlFor={`${prefix}-ext-field-${field.id}`}>{field.label}</label>
            <div className="ext-date-row">
              <div className="ext-date-control">
                <input
                  id={`${prefix}-ext-field-${field.id}`}
                  type={field.kind === "datetime" ? "datetime-local" : field.kind}
                  className="ext-input ext-date-input"
                  value={value}
                  onChange={(event) => onFieldChange(field.id, event.target.value)}
                />
                {field.kind === "date" && !value && (
                  <span className="ext-date-empty" aria-hidden="true">
                    Choose date <CalendarDays size={14} />
                  </span>
                )}
              </div>
              {field.presets && (
                <div className="ext-presets">
                  {field.presets.map((preset) => (
                    <button
                      key={preset.label}
                      aria-pressed={value === preset.value}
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
            <label htmlFor={`${prefix}-ext-field-${field.id}`}>{field.label}</label>
            <div className="ext-url-input-row">
              <input
                id={`${prefix}-ext-field-${field.id}`}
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
  const id = useId() + "-ext-field-" + field.id;
  const expanded = focused && suggestions.length > 0;
  const listId = id + "-suggestions";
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
          role="combobox" aria-autocomplete="list" aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          aria-activedescendant={expanded && suggestions[active] ? listId + "-" + active : undefined}
          autoComplete="off" placeholder={field.placeholder ?? "Add tag…"}
          onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); setActive(-1); if (draft) commit(draft); }}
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
              const next = e.key === "ArrowDown" ? active + 1 : active <= 0 ? suggestions.length - 1 : active - 1;
              setActive(next % suggestions.length);
            }
          }} />
        {expanded && <div className="ext-tag-suggestions" role="listbox" id={listId} aria-label={field.label}>
          {suggestions.map((suggestion, i) =>
            <button type="button" className="ext-chip" key={suggestion} data-active={i === active}
              role="option" tabIndex={-1} id={listId + "-" + i} aria-selected={i === active}
              title={suggestion} onMouseDown={e => e.preventDefault()} onClick={() => commit(suggestion)}>
              <Plus size={11}/><span>{suggestion}</span>
            </button>)}
        </div>}
        {error && <span className="ext-field-error">{error}</span>}
      </div>
    </div>
  );
}
