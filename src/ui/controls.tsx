import { t } from "../i18n.ts";
// Adapted from shadcn/ui's Base UI components, using Beam's CSS tokens.
import { Menu } from "@base-ui/react/menu";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { Input as InputPrimitive } from "@base-ui/react/input";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { Check, ChevronDown, Ellipsis } from "lucide-react";
import { useRef, type ComponentProps, type ReactNode, type RefObject } from "react";
import "./controls.css";

export const MenuItem = Menu.Item;

export function OverflowMenu({ label, disabled, trigger, children }: {
  label: string;
  disabled?: boolean;
  trigger?: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  return <Menu.Root>
    <Menu.Trigger ref={trigger} aria-label={label} title={label} disabled={disabled} className="icon-button">
      <Ellipsis size={16} />
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner align="end" sideOffset={4} className="manager-positioner">
        <Menu.Popup className="manager-menu" onKeyDown={event => event.stopPropagation()}>
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>;
}

export function Button({ className, variant = "default", ...props }: ComponentProps<typeof ButtonPrimitive> & {
  variant?: "default" | "ghost" | "destructive";
}) {
  return <ButtonPrimitive data-slot="button" data-variant={variant}
    className={className ? `ui-button ${className}` : "ui-button"} {...props} />;
}

export function Input({ className, ...props }: ComponentProps<typeof InputPrimitive>) {
  return <InputPrimitive data-slot="input" className={className ? `ui-input ${className}` : "ui-input"} {...props} />;
}

export function Switch(props: Omit<SwitchPrimitive.Root.Props, "className" | "children">) {
  return (
    <SwitchPrimitive.Root data-slot="switch" className="ui-switch" {...props}>
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className="ui-switch-thumb" />
    </SwitchPrimitive.Root>
  );
}

export function Select({ id, label, trigger, options, value, disabled, onChange, renderOption, optionDisabled }: {
  id?: string;
  label: string;
  options: string[];
  trigger?: ReactNode;
  renderOption?: (value: string) => ReactNode;
  optionDisabled?: (value: string) => boolean;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <SelectPrimitive.Root value={value} items={options.map((option) => ({ label: option, value: option }))}
      disabled={disabled} onValueChange={(next) => { if (next !== null) onChange(next); }}>
      <SelectPrimitive.Trigger id={id} data-slot="select-trigger" className="ui-select-trigger" aria-label={label} title={trigger ? label : undefined}>
        {trigger ?? <SelectPrimitive.Value className="ui-select-value">{renderOption?.(value)}</SelectPrimitive.Value>}
        <SelectPrimitive.Icon render={<ChevronDown size={14} aria-hidden="true" />} />
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner className="ui-select-positioner" sideOffset={4} align="end" alignItemWithTrigger={false}>
          <SelectPrimitive.Popup data-slot="select-content" className="ui-select-content">
            <SelectPrimitive.List>
              {options.map((option) => (
                <SelectPrimitive.Item key={option} value={option} disabled={optionDisabled?.(option)} data-slot="select-item" className="ui-select-item">
                  <SelectPrimitive.ItemText>{renderOption ? renderOption(option) : option}</SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator><Check size={13} aria-hidden="true" /></SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export function Badge({ children, accent }: { children: ReactNode; accent?: boolean }) {
  return <span data-slot="badge" data-accent={accent || undefined} className="ui-badge">{children}</span>;
}

export function Alert({ children }: { children: ReactNode }) {
  return <div data-slot="alert" className="ui-alert" role="alert">{children}</div>;
}

export function ConfirmDialog({ onDiscard, neutral, confirmDisabled, title, description, confirmLabel, cancelLabel, busy, error, children, initialFocus, returnFocus, onCancel, onConfirm }: {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  neutral?: boolean;
  confirmDisabled?: boolean;
  busy?: boolean;
  error?: string;
  children?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null> | "cancel";
  returnFocus?: RefObject<HTMLElement | null> | (() => HTMLElement | null);
  onCancel: () => void;
  onConfirm: () => void;
  onDiscard?: () => void;
}) {
  const confirm = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog.Root open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop data-slot="alert-dialog-overlay" className="ui-dialog-overlay" />
        <AlertDialog.Popup data-slot="alert-dialog-content" className="ui-dialog" initialFocus={initialFocus === "cancel" ? cancel : initialFocus ?? confirm}
          finalFocus={returnFocus} aria-busy={busy}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229) return;
            // Holding Enter must never accept the next queued confirmation.
            if (event.repeat || busy) {
              event.preventDefault();
              return;
            }
            const target = event.target as HTMLElement;
            if (target.closest("button, a, summary, textarea, select, [contenteditable=true], [role=switch]")) return;
            event.preventDefault();
            if (!confirmDisabled) confirm.current?.click();
          }}>
          <AlertDialog.Title data-slot="alert-dialog-title">{title}</AlertDialog.Title>
          <AlertDialog.Description data-slot="alert-dialog-description">{description}</AlertDialog.Description>
          {children}
          {error && <Alert>{error}</Alert>}
          <div data-slot="alert-dialog-footer" className="ui-dialog-footer">
            {onDiscard && <Button variant="destructive" disabled={busy} onClick={onDiscard}>{t("Discard")}</Button>}
            <AlertDialog.Close ref={cancel} render={<Button disabled={busy} />}>{cancelLabel ?? t("Cancel")}</AlertDialog.Close>
            <Button ref={confirm} variant={neutral ? "default" : "destructive"} disabled={busy || confirmDisabled} onClick={onConfirm}>{confirmLabel}</Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
