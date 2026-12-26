import { t } from "../i18n.ts";
import { Combobox } from "@base-ui/react/combobox";
import { Tabs } from "@base-ui/react/tabs";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useId } from "react";
import { Check, ChevronDown } from "lucide-react";

import type { ChoiceProps } from "./choices";

export default function ChoiceControls({ kind, label, value, options, onChange }: ChoiceProps) {
  const name = useId();
  if (kind === "radio") return <div role="radiogroup" aria-label={label} className="ui-radio-group">
    {options.map(o => <label key={o.value}>
      <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />{o.label}
    </label>)}
  </div>;
  if (kind === "tabs") return (
    <Tabs.Root value={value} onValueChange={next => onChange(String(next))}>
      <Tabs.List className="ui-choices" aria-label={label}>
        {options.map(o => <Tabs.Tab key={o.value} value={o.value}>{o.label}</Tabs.Tab>)}
      </Tabs.List>
    </Tabs.Root>
  );
  if (kind === "segmented") return (
    <ToggleGroup className="ui-choices" aria-label={label} value={[value]}
      onValueChange={next => { if (next.length) onChange(next[0]); }}>
      {options.map(o => <Toggle key={o.value} value={o.value}>{o.label}</Toggle>)}
    </ToggleGroup>
  );

  return (
    <Combobox.Root items={options} value={options.find(o => o.value === value) ?? null}
      isItemEqualToValue={(a, b) => a.value === b.value}
      onValueChange={next => { if (next) onChange(next.value); }}>
      <Combobox.Trigger className="ui-select-trigger" aria-label={label}>
        <span className="ui-select-value"><Combobox.Value placeholder={label} /></span><ChevronDown size={14} />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="ui-select-positioner">
          <Combobox.Popup className="ui-select-content ui-combobox">
            <Combobox.Input autoFocus className="ui-input" aria-label={label} placeholder={label} />
            <Combobox.Empty>{t("No matches")}</Combobox.Empty>
            <Combobox.List>
              {(item: ChoiceProps["options"][number]) => <Combobox.Item key={item.value} value={item} className="ui-select-item">
                {item.label}<Combobox.ItemIndicator><Check size={13} /></Combobox.ItemIndicator>
              </Combobox.Item>}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
