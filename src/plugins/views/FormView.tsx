import { t } from "../../i18n.ts";
import { actionTitle, formatShortcut } from "../../shortcuts";
import { PasswordGenerator } from "./PasswordGenerator";
import { DateTimeInput } from "./DateTimeInput";
import { Checklist } from "./Checklist";
import { parseTags } from "@beam/plugin-sdk";
import { formatBytes } from "../../formatBytes";
import type { ActionItem, FormField, FormView } from "@beam/plugin-sdk";
import { CalendarDays, Check, Pipette, Eye, EyeOff, ChevronRight, Link2, Paperclip, Plus, X } from "lucide-react";
import { IconPicker } from "../../IconPicker";
import { Choices } from "../../ui/choices";
import { Select } from "../../ui/controls";
import { PluginIcon, resolveIconGlyph } from "../../PluginIcon";
import { useEffect, useId, useState, type RefObject } from "react";
import { InlineAction } from "../components/InlineAction";
import { MarkdownField, type MarkdownHost } from "./MarkdownField";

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
    {[t("Red"), t("Green"), t("Blue")].map((name, i) => <div key={name} className="ext-channel" data-channel={i}>
      <span>{name}</span>
      <input type="range" min={0} max={255} value={channels[i]} aria-label={name}
        onChange={event => change(i, event.target.valueAsNumber)} />
      <input type="number" min={0} max={255} step={1} aria-label={t("{0} value", name)}
        value={empty === i ? "" : channels[i]}
        onBlur={() => setEmpty(undefined)}
        onChange={event => event.target.value === "" ? setEmpty(i) : change(i, event.target.valueAsNumber)} />
    </div>)}
  </fieldset>;
}

export function FormBody({
  view,
  enterSubmits,
  markdownHost,
  acknowledgedEvent,
  firstInputRef,
  urlDrafts,
  onUrlDraftChange,
  onFieldChange: sendFieldChange,
  onAction,
  onSubmit,
  copyTemporary,
}: {
  copyTemporary: (value: string) => Promise<void>;
  view: FormView;
  enterSubmits?: boolean;
  markdownHost?: MarkdownHost;
  acknowledgedEvent: number;
  firstInputRef: RefObject<HTMLInputElement | null>;
  urlDrafts: Record<string, string>;
  onUrlDraftChange: (fieldId: string, value: string) => void;
  onFieldChange: (fieldId: string, value: string) => number | undefined;
  onAction: (action: ActionItem) => void;
  onSubmit: () => void;
}) {
  const prefix = useId();
  const invalidText = view.fields.find(field => field.kind === "text" && view.errors?.[field.id])?.id;
  useEffect(() => {
    if (!invalidText) return;
    const field = document.getElementById(`${prefix}-ext-field-${invalidText}`);
    if (field?.getClientRects().length && !field.closest("[inert]")) field.focus();
  }, [prefix, invalidText]);
  const layout = view.composition;
  const [visible, setVisible] = useState<string>();
  const centered = layout?.kind === "centered";
  const grouped = layout?.kind === "grouped";
  const HeadingIcon = layout && resolveIconGlyph(layout.icon);
  const toggle = grouped ? layout.toggle : undefined;
  const ToggleIcon = toggle && resolveIconGlyph(toggle.icon);
  const byId = new Map(view.fields.map(field => [field.id, field]));
  const toggleField = toggle && byId.get(toggle.field);
  let boundAutoFocus = false;
  const [edits, setEdits] = useState<Record<string, { eventId: number; value: string }>>({});

  function onFieldChange(id: string, value: string) {
    // A sensitive prompt can switch identities. Clear credentials before showing
    // the next choice, including while the worker is still handling the switch.
    if (centered && view.sensitiveSession && byId.get(id)?.kind === "select") {
      firstInputRef.current?.form?.querySelectorAll<HTMLInputElement>("input[data-masked-field]")
        .forEach(input => { input.value = ""; });
      setVisible(undefined);
    }
    const eventId = sendFieldChange(id, value);
    if (eventId !== undefined) setEdits((current) => ({ ...current, [id]: { eventId, value } }));
  }

  function fieldValue(field: FormField) {
    const edit = edits[field.id];
    return edit && edit.eventId > acknowledgedEvent ? edit.value : "value" in field ? field.value : "";
  }

  const checked = toggleField && fieldValue(toggleField) === "true";
  const documentForm = view.layout === "document";
  const title = grouped ? byId.get(layout.titleField) : view.layout && view.fields.find(field => field.kind === "text");
  const checkbox = view.statusBadge?.checkbox;
  const checkAction = checkbox && view.actions?.find(action => action.id === checkbox.actionId);
  const body = view.layout && view.fields.find(field => field.kind === "textarea");
  const checklistComposer = view.layout === "composer" && !!title && !!body &&
    view.fields.some(field => field.kind === "checklist");
  const options = view.layout === "composer" ? view.fields.filter(field => field !== title && field !== body) : [];
  if (checklistComposer) {
    const order = (field: FormField) => field.kind === "tags" ? -1 : field.kind === "checklist" ? 1 : 0;
    options.sort((a, b) => order(a) - order(b));
  }
  const destination = documentForm && view.fields.find(field => field.kind === "select");
  const markdown = documentForm && view.markdownDocument;
  const text = documentForm && body ? fieldValue(body) : "";
  const words = text.match(/\S+/g)?.length ?? 0;
  const characters = markdown ? Array.from(text).length : 0;
  const tags = markdown && view.fields.find(field => field.kind === "tags");
  const saveStatus = view.tab?.dirty || view.dirty ? t("Unsaved") : view.tab?.documentId ? t("Saved") : t("New draft");

  function renderField(field: FormField) {
    const fieldError = view.errors?.[field.id];
    const value = fieldValue(field);
    switch (field.kind) {
      case "checklist":
        return <Checklist key={field.id} label={field.label} value={value} placeholder={field.placeholder}
          onChange={next => onFieldChange(field.id, next)} />;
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
        const reveal = field.masked && layout && visible === field.id;
        const Visibility = reveal ? EyeOff : Eye;
        const toggleLabel = (reveal ? t("Hide ") : t("Show ")) + field.label;
        const insert = field.insertText;
        const fieldId = `${prefix}-ext-field-${field.id}`;
        const label = <label className={field === title || centered ? "sr-only" : undefined} htmlFor={fieldId}>{field.label}</label>;
        const useRefForFocus = !boundAutoFocus && (field.autoFocus ?? (!title || field === title));
        if (useRefForFocus) boundAutoFocus = true;
        return (
          <div key={field.id} className="ext-field" data-title={field === title || undefined}>
            {field === title && checkbox && checkAction && (
              <button type="button" role="checkbox" className="ext-leading" aria-checked={checkbox.checked}
                aria-label={checkAction.label} title={actionTitle(checkAction)}
                onMouseDown={event => event.preventDefault()}
                onClick={() => onAction(checkAction)}>
                <span aria-hidden="true" data-checked={checkbox.checked || undefined}
                  className={`ext-leading-mark ext-color-${checkbox.checked ? view.statusBadge?.color ?? "green" : "muted"}`}>
                  {checkbox.checked && <Check size={14} strokeWidth={3} />}
                </span>
              </button>
            )}
            {insert ? <div className="ext-field-header">
              {label}
              <button type="button" className="text-button" title={insert.value}
                onMouseDown={event => event.preventDefault()}
                onClick={() => {
                  const input = document.getElementById(fieldId) as HTMLInputElement | null;
                  if (!input) return;
                  const start = input.selectionStart ?? input.value.length;
                  const end = input.selectionEnd ?? start;
                  input.focus();
                  if (input.maxLength >= 0 && input.value.length - (end - start) + insert.value.length > input.maxLength) return;
                  input.setRangeText(insert.value, start, end, "end");
                  onFieldChange(field.id, input.value);
                }}>{insert.label}</button>
            </div> : label}
            <input
              ref={useRefForFocus ? firstInputRef : undefined}
              id={fieldId}
              type={field.masked && !reveal ? "password" : "text"}
              aria-invalid={!!fieldError || undefined}
              aria-describedby={fieldError ? `${prefix}-error-${field.id}` : undefined}
              data-masked-field={field.masked ? field.id : undefined}
              autoComplete={field.masked || view.sensitiveSession ? "off" : undefined}
              autoCapitalize={field.masked || view.sensitiveSession ? "off" : undefined}
              spellCheck={field.masked || view.sensitiveSession ? false : undefined}
              className="ext-input"
              required={field.required}
              list={field.suggestions?.length ? `${prefix}-ext-suggestions-${field.id}` : undefined}
              onKeyDown={event => {
                if ((field.masked || view.sensitiveSession) && event.key === "Enter" && !event.nativeEvent.isComposing &&
                    !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
                  event.preventDefault();
                  if (!event.repeat) onSubmit();
                  return;
                }
                if (enterSubmits || field !== title || !body || event.key !== "Enter" || event.nativeEvent.isComposing ||
                    event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                event.currentTarget.form?.querySelector<HTMLElement>(".markdown-rich:not([hidden]), textarea:not([inert])")?.focus();
              }}
              maxLength={field.maxLength}
              placeholder={field.placeholder ?? (centered ? field.label : undefined)}
              {...(field.masked ? { defaultValue: field.value } : {
                value, onChange: (event) => onFieldChange(field.id, event.target.value),
              })}
            />
            {field.pickColor && <button type="button" className="icon-button ext-pipette"
              title={actionTitle(field.pickColor)} aria-label={field.pickColor.label}
              onMouseDown={event => event.preventDefault()}
              onClick={() => onAction(field.pickColor!)}><Pipette size={16} /></button>}
            {field.generator && field.masked && view.sensitiveSession && <PasswordGenerator options={field.generator} copy={copyTemporary}
              apply={password => {
                const input = document.getElementById(`${prefix}-ext-field-${field.id}`) as HTMLInputElement | null;
                if (!input) return;
                setVisible(undefined);
                input.type = "password";
                input.value = password;
                input.dispatchEvent(new Event("input", { bubbles: true }));
                input.focus();
              }} />}
            {layout && field.masked && <button type="button" className="icon-button ext-visibility" tabIndex={-1}
              title={toggleLabel} aria-label={toggleLabel} aria-pressed={!!reveal}
              onMouseDown={event => event.preventDefault()}
              onClick={() => setVisible(reveal ? undefined : field.id)}><Visibility size={15} /></button>}
            {!!field.suggestions?.length && <datalist id={`${prefix}-ext-suggestions-${field.id}`}>
              {field.suggestions.map(item => <option key={item} value={item}/>)}
            </datalist>}
            {fieldError && <span id={`${prefix}-error-${field.id}`} role="alert" className="ext-field-error">{fieldError}</span>}
          </div>
        );
      }

      case "textarea":
        if (grouped && field.collapsed) return <details key={field.id} className="ext-disclosure">
          <summary><ChevronRight size={14} aria-hidden="true" />{field.label}
            {value && <span>••••••••</span>}</summary>
          <textarea className="ext-textarea" rows={field.rows ?? 3} aria-label={field.label}
            autoComplete="off" spellCheck={false} maxLength={field.maxLength} value={value}
            onChange={event => onFieldChange(field.id, event.target.value)} />
          {fieldError && <span role="alert" className="ext-field-error">{fieldError}</span>}
        </details>;
        if (field === body && markdown) return <MarkdownField key={field.id}
          host={markdownHost} field={field} view={view} value={value} error={fieldError}
          onChange={value => onFieldChange(field.id, value)} />;
        return (
          <div key={field.id} className="ext-field" data-body={field === body || undefined}>
            <label className={field === body ? "sr-only" : undefined} htmlFor={`${prefix}-ext-field-${field.id}`}>{field.label}</label>
            <textarea
              id={`${prefix}-ext-field-${field.id}`}
              className="ext-textarea"
              rows={field.rows ?? 3}
              autoComplete={view.sensitiveSession ? "off" : undefined}
              spellCheck={view.sensitiveSession ? false : undefined}
              maxLength={field.maxLength}
              placeholder={field.placeholder}
              value={value}
              onChange={(event) => onFieldChange(field.id, event.target.value)}
            />
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );

      case "select": {
        const options = new Map(field.options.map(item => [item.value, item]));
        if (field === destination) {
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
                custom={field.allowUpload}
                value={value}
                onChange={(v) => onFieldChange(field.id, v)}
              />
            ) : field.style === "segmented" && !checklistComposer ? (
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
            ) : (
              <Select
                id={`${prefix}-ext-field-${field.id}`}
                label={field.label}
                options={Array.from(options.keys())}
                value={value}
                onChange={(v) => onFieldChange(field.id, v)}
                renderOption={(v) => {
                  const opt = options.get(v);
                  return (
                    <span className="icon-option">
                      {opt?.icon && <PluginIcon icon={opt.icon} />}
                      {opt?.color && <span className={`ext-dot ext-color-${opt.color}`} aria-hidden="true" />}
                      <span>{opt?.label ?? v}</span>
                    </span>
                  );
                }}
              />
            )}
            {fieldError && <span className="ext-field-error">{fieldError}</span>}
          </div>
        );
      }

      case "time":
      case "datetime":
      case "date":
        return (
          <div key={field.id} className="ext-field">
            <label htmlFor={`${prefix}-ext-field-${field.id}`}>{field.label}</label>
            <div className="ext-date-row">
              {field.kind === "datetime" ? <DateTimeInput id={`${prefix}-ext-field-${field.id}`}
                label={field.label} value={value} onChange={next => onFieldChange(field.id, next)} />
                : <div className="ext-date-control">
                <input
                  id={`${prefix}-ext-field-${field.id}`}
                  type={field.kind}
                  className="ext-input ext-date-input"
                  value={value}
                  onChange={(event) => onFieldChange(field.id, event.target.value)}
                />
                {field.kind === "date" && !value && (
                  <span className="ext-date-empty" aria-hidden="true">
                    {t("Choose date")} <CalendarDays size={14} />
                  </span>
                )}
              </div>}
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
                onClick={() => onAction({ id: field.addActionId, label: t("Add Files") })}
              >
                <Paperclip size={13} /> {t("Add Files…")} </button>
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
                          label: t("Open"),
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
                      aria-label={t("Remove {0}", file.name)}
                      onClick={() =>
                        onAction({
                          id: field.removeActionId,
                          label: t("Remove"),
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
          onAction({ id: field.addActionId, label: t("Add Link"), payload: { url: draft.trim() } });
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
                <Plus size={13} /> {t("Add")} </button>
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
                          label: t("Open"),
                          payload: { url: link.url },
                        })
                      }
                    >
                      {link.label || link.url}
                    </button>
                    <button
                      type="button"
                      className="ext-attachment-remove"
                      aria-label={t("Remove {0}", link.label || link.url)}
                      onClick={() =>
                        onAction({
                          id: field.removeActionId,
                          label: t("Remove"),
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
      data-composition={layout?.kind}
      data-checklist={checklistComposer || undefined}
      onInput={event => { if (grouped) event.currentTarget.dataset.edited = "true"; }}
      className="ext-scroll ext-form" data-editor={view.editor || undefined} data-layout={view.layout}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {centered && HeadingIcon && <header><HeadingIcon size={25} strokeWidth={1.6} aria-hidden="true" />
        <h2>{view.title}</h2></header>}
      {view.notice && <div role="status" className="ext-editor-notice">{view.notice}</div>}
      {!documentForm && !centered && view.toolbar && <div className="ext-editor-tools">{view.toolbar.map(action =>
        <button key={action.id} type="button" className="text-button" onClick={() => onAction(action)}>{action.label}</button>
      )}</div>}
      {grouped && title && HeadingIcon ? <>
        <header>
          <HeadingIcon size={20} aria-hidden="true" />
          {renderField(title)}
          {toggleField && ToggleIcon && <button className="icon-button" type="button" tabIndex={-1}
            onMouseDown={event => event.preventDefault()}
            aria-label={toggleField.label} aria-pressed={checked} title={toggleField.label}
            onClick={event => {
              event.currentTarget.form!.dataset.edited = "true";
              onFieldChange(toggleField.id, checked ? "false" : "true");
            }}><ToggleIcon size={17} fill={checked ? "currentColor" : "none"} /></button>}
        </header>
        {layout.groups.map((rows, index) => <div className="ext-field-group" key={index}>
          {rows.map(row => <div className="ext-field-row" key={row[0]}>
            {row.map(id => renderField(byId.get(id)!))}
          </div>)}
        </div>)}
      </> : view.layout === "composer" && title && body ? <>
        {renderField(title)}
        {!checklistComposer && renderField(body)}
        <div className="ext-composer-options">{options.map(renderField)}</div>
        {checklistComposer && renderField(body)}
      </> : markdown && title && body ? <>
        {renderField(title)}
        <div className="ext-document-meta">
          {destination && renderField(destination)}
          {tags && renderField(tags)}
        </div>
        {renderField(body)}
        {view.fields.filter(field => field !== title && field !== destination && field !== tags && field !== body).map(renderField)}
      </> : view.fields.map(field => field === destination ? null : renderField(field))}
      {centered && !!view.toolbar?.length && <div className="ext-centered-actions">
        {view.toolbar.map(action => <InlineAction key={action.id} action={action} run={onAction} />)}
      </div>}
      {!!view.outputs?.length && <div className="ext-outputs">
        {view.outputs.map(({label, value, action, highlighted}) =>
          <div key={label} data-highlighted={highlighted || undefined}>
            <span>{label}</span><code>{value}</code>
            {highlighted && action?.keybinding && <kbd>{formatShortcut(action.keybinding)}</kbd>}
            {action && <InlineAction action={action} run={onAction} />}
          </div>
        )}
      </div>}
      {documentForm && <div className="ext-document-status">
        {markdown && title && body ? <>
          <span>{words === 1 ? t("1 word") : t("{0} words", words)} · {characters === 1 ? t("1 character") : t("{0} characters", characters)}</span>
          <span>{saveStatus}</span>
        </> : <>
          {destination && renderField(destination)}
          {body && <span>{body.label} · {words} {words === 1 ? "word" : "words"}</span>}
        </>}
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
          <button type="button" className="ext-chip ext-chip-blue" key={tag} aria-label={t("Remove ") + tag}
            title={tag} onMouseDown={e => e.preventDefault()} onClick={() => update(tags.filter((_, i) => i !== index), draft)}>
            <span>{tag}</span><X size={11} />
          </button>)}
        <input id={id} value={draft} data-field-focus={field.autoFocus || undefined}
          role="combobox" aria-autocomplete="list" aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          aria-activedescendant={expanded && suggestions[active] ? listId + "-" + active : undefined}
          autoComplete="off" placeholder={field.placeholder ?? t("Add tag…")}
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
