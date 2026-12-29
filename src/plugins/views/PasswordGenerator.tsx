import type { GeneratorOptions } from "@beam/plugin-sdk";
import { t } from "../../i18n.ts";
import { Popover } from "@base-ui/react/popover";
import { Check, Copy, Dices, Eye, EyeOff, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "../../ui/controls";
import { generatePassword, groups } from "./password";

type Group = keyof typeof groups;
const all = Object.keys(groups) as Group[];

export function PasswordGenerator({ apply, copy, options }: { options: GeneratorOptions | true;
  apply: (value: string) => void; copy: (value: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger type="button" tabIndex={-1} title={t("Generate password")} aria-label={t("Generate password")}
      className="icon-button ext-generator-trigger"><Dices size={15} /></Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner align="end" sideOffset={6} className="ext-chat-position">
        <Popover.Popup className="ext-chat-popover ext-generator">
          {open && <Options options={options === true ? { length: 20, groups: all, excludeSimilar: false } : options} copy={copy} apply={value => { setOpen(false); apply(value); }} />}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

function Options({ apply, copy, options }: { options: GeneratorOptions; apply: (value: string) => void; copy: (value: string) => Promise<void> }) {
  const [length, setLength] = useState(options.length);
  const [enabled, setEnabled] = useState(options.groups);
  const [exclude, setExclude] = useState(options.excludeSimilar);
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState(() => generatePassword(length, enabled, exclude));
  const [status, setStatus] = useState("");
  function regenerate(size = length, selected = enabled, omit = exclude) {
    setValue(generatePassword(size, selected, omit));
    setLength(size);
    setEnabled(selected);
    setExclude(omit);
    setStatus("");
  }
  const EyeIcon = visible ? EyeOff : Eye;
  const CopyIcon = status === "Copied" ? Check : Copy;
  return <>
    <Popover.Title>{t("Generate password")}</Popover.Title>
    <div className="ext-generator-preview">
      <input type={visible ? "text" : "password"} readOnly value={value} autoComplete="off"
        aria-label={t("Generated password")} spellCheck={false} />
      <button type="button" className="icon-button" aria-label={visible ? t("Hide password") : t("Reveal password")}
        onClick={() => setVisible(!visible)}><EyeIcon size={15} /></button>
      <button type="button" className="icon-button" title={t("Regenerate")} aria-label={t("Regenerate")}
        onClick={() => regenerate()}><RefreshCw size={14} /></button>
      <button type="button" className="icon-button" title={t("Copy for 30 seconds")} aria-label={t("Copy password")}
        onClick={() => void copy(value).then(() => setStatus(t("Copied")), () => setStatus(t("Copy failed")))}><CopyIcon size={14} /></button>
    </div>
    <label>{t("Length")} <input type="range" min={8} max={128} value={length}
      onChange={e => regenerate(e.target.valueAsNumber)} /><output>{length}</output></label>
    <div className="ext-generator-choices">{all.map(name => <label key={name}>
      <input type="checkbox" checked={enabled.includes(name)} disabled={enabled.length === 1 && enabled[0] === name}
        onChange={e => regenerate(length, e.target.checked ? [...enabled, name] : enabled.filter(key => key !== name))} />
      {name}
    </label>)}</div>
    <label><input type="checkbox" checked={exclude} onChange={e => regenerate(length, enabled, e.target.checked)} />
      {t("Exclude similar characters")}</label>
    <footer><span role="status">{status}</span><Button type="button" onClick={() => apply(value)}>{t("Use Password")}</Button></footer>
  </>;
}
