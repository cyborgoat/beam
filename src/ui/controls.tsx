// Adapted from shadcn/ui's Base UI components, using Beam's CSS tokens.
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { Input as InputPrimitive } from "@base-ui/react/input";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { Check, ChevronDown } from "lucide-react";
import { useRef, type ComponentProps, type ReactNode, type RefObject } from "react";
import "./controls.css";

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

export function Select({ id, label, options, value, disabled, onChange, renderOption }: {
  id?: string;
  label: string;
  options: string[];
  renderOption?: (value: string) => ReactNode;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <SelectPrimitive.Root value={value} items={options.map((option) => ({ label: option, value: option }))}
      disabled={disabled} onValueChange={(next) => { if (next !== null) onChange(next); }}>
      <SelectPrimitive.Trigger id={id} data-slot="select-trigger" className="ui-select-trigger" aria-label={label}>
        <SelectPrimitive.Value className="ui-select-value">{renderOption?.(value)}</SelectPrimitive.Value>
        <SelectPrimitive.Icon render={<ChevronDown size={14} aria-hidden="true" />} />
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner className="ui-select-positioner" sideOffset={4} align="end" alignItemWithTrigger={false}>
          <SelectPrimitive.Popup data-slot="select-content" className="ui-select-content">
            <SelectPrimitive.List>
              {options.map((option) => (
                <SelectPrimitive.Item key={option} value={option} data-slot="select-item" className="ui-select-item">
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

export function ConfirmDialog({ neutral, confirmDisabled, title, description, confirmLabel, busy, error, children, returnFocus, onCancel, onConfirm }: {
  title: string;
  description: string;
  confirmLabel: string;
  neutral?: boolean;
  confirmDisabled?: boolean;
  busy?: boolean;
  error?: string;
  children?: ReactNode;
  returnFocus?: RefObject<HTMLElement | null> | (() => HTMLElement | null);
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog.Root open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop data-slot="alert-dialog-overlay" className="ui-dialog-overlay" />
        <AlertDialog.Popup data-slot="alert-dialog-content" className="ui-dialog" initialFocus={cancel}
          finalFocus={returnFocus} aria-busy={busy}>
          <AlertDialog.Title data-slot="alert-dialog-title">{title}</AlertDialog.Title>
          <AlertDialog.Description data-slot="alert-dialog-description">{description}</AlertDialog.Description>
          {children}
          {error && <Alert>{error}</Alert>}
          <div data-slot="alert-dialog-footer" className="ui-dialog-footer">
            <AlertDialog.Close render={<Button ref={cancel} disabled={busy} />}>Cancel</AlertDialog.Close>
            <Button variant={neutral?"default":"destructive"} disabled={busy || confirmDisabled} onClick={onConfirm}>{confirmLabel}</Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
