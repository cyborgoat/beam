import { t } from "./i18n.ts";
import { useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { FormSelectOption } from "@beam/plugin-sdk";
import { PluginIcon } from "./PluginIcon";
import { Button, Input } from "./ui/controls";

export function IconPicker({
  label,
  value,
  options,
  onChange,
  custom = false,
}: {
  label: string;
  value: string;
  options: FormSelectOption[];
  onChange(value: string): void;
  custom?: boolean;
}) {
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const selected = options.find((item) => item.value === value);
  const matches = options.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  function close() {
    setOpen(false);
    setQuery("");
    trigger.current?.focus();
  }
  return (
    <div
      className="icon-picker"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
          setQuery("");
        }
      }}
      onKeyDown={(event) => {
        if (!open) return;
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          close();
          return;
        }
        const buttons = Array.from(grid.current?.querySelectorAll("button") ?? []);
        const i = buttons.indexOf(event.target as HTMLButtonElement);
        if (event.key === "Enter" && i < 0) {
          event.preventDefault();
          buttons[0]?.click();
        }
        if (event.key.startsWith("Arrow") && (i >= 0 || event.key === "ArrowDown")) {
          event.preventDefault();
          const cols = getComputedStyle(grid.current!).gridTemplateColumns.split(" ").length;
          const offset =
            event.key === "ArrowDown"
              ? cols
              : event.key === "ArrowUp"
                ? -cols
                : event.key === "ArrowRight"
                  ? 1
                  : -1;
          buttons[i < 0 ? 0 : i + offset]?.focus();
        }
      }}
    >
      <Button
        ref={trigger}
        onMouseDown={(e) => {
          if (open) e.preventDefault();
        }}
        type="button"
        aria-expanded={open}
        aria-label={label + ": " + (selected?.label ?? t("Custom"))}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <PluginIcon icon={selected?.icon ?? value} custom={custom} />
        {selected?.label ?? t("Custom")}
        <ChevronDown size={14} />
      </Button>
      {custom && <label className="text-button">{t("Upload icon")} <input type="file" hidden accept="image/png,image/webp,image/jpeg" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          if (file.size > 512 * 1024) return setError(t("Choose an image up to 512 KB."));
          const reader = new FileReader();
          reader.onload = () => { setError(""); onChange("upload:" + String(reader.result).split(",")[1]); };
          reader.onerror = () => setError(t("Could not read image."));
          reader.readAsDataURL(file);
        }}/>
      </label>}
      {error && <span role="alert">{error}</span>}
      {open && (
        <div className="icon-panel">
          <Input
            autoFocus
            aria-label={t("Search icons")}
            placeholder={t("Search icons…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div ref={grid} className="icon-grid" role="group" aria-label={label}>
            {matches.map((item) => (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                key={item.value}
                title={item.label}
                aria-label={item.label}
                aria-pressed={value === item.value}
                onClick={() => {
                  onChange(item.value);
                  close();
                }}
              >
                <PluginIcon icon={item.icon ?? item.value} />
              </button>
            ))}
          </div>
          {!matches.length && <span role="status">{t("No matching icons")}</span>}
        </div>
      )}
    </div>
  );
}
