import { Popover } from "@base-ui/react/popover";
import { Check, Copy, Dices, Eye, EyeOff, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "../../ui/controls";
import { generatePassword, groups } from "./password";

type Group = keyof typeof groups;
const all = Object.keys(groups) as Group[];

export function PasswordGenerator({ apply, copy }: {
  apply: (value: string) => void; copy: (value: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger type="button" tabIndex={-1} title="Generate password" aria-label="Generate password"
      className="icon-button ext-generator-trigger"><Dices size={15} /></Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner align="end" sideOffset={6} className="ext-chat-position">
        <Popover.Popup className="ext-chat-popover ext-generator">
          {open && <Options copy={copy} apply={value => { setOpen(false); apply(value); }} />}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

function Options({ apply, copy }: { apply: (value: string) => void; copy: (value: string) => Promise<void> }) {
  const [length, setLength] = useState(20);
  const [enabled, setEnabled] = useState(all);
  const [exclude, setExclude] = useState(false);
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState(() => generatePassword(20, all, false));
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
    <Popover.Title>Generate password</Popover.Title>
    <div className="ext-generator-preview">
      <input type={visible ? "text" : "password"} readOnly value={value} autoComplete="off"
        aria-label="Generated password" spellCheck={false} />
      <button type="button" className="icon-button" aria-label={visible ? "Hide password" : "Reveal password"}
        onClick={() => setVisible(!visible)}><EyeIcon size={15} /></button>
      <button type="button" className="icon-button" title="Regenerate" aria-label="Regenerate"
        onClick={() => regenerate()}><RefreshCw size={14} /></button>
      <button type="button" className="icon-button" title="Copy for 30 seconds" aria-label="Copy password"
        onClick={() => void copy(value).then(() => setStatus("Copied"), () => setStatus("Copy failed"))}><CopyIcon size={14} /></button>
    </div>
    <label>Length <input type="range" min={8} max={128} value={length}
      onChange={e => regenerate(e.target.valueAsNumber)} /><output>{length}</output></label>
    <div className="ext-generator-choices">{all.map(name => <label key={name}>
      <input type="checkbox" checked={enabled.includes(name)} disabled={enabled.length === 1 && enabled[0] === name}
        onChange={e => regenerate(length, e.target.checked ? [...enabled, name] : enabled.filter(key => key !== name))} />
      {name}
    </label>)}</div>
    <label><input type="checkbox" checked={exclude} onChange={e => regenerate(length, enabled, e.target.checked)} />
      Exclude similar characters</label>
    <footer><span role="status">{status}</span><Button type="button" onClick={() => apply(value)}>Use Password</Button></footer>
  </>;
}
