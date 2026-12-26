"use client";

import { useState } from "react";

export type Preview = { url: string; alt: string; label: string };

type Props = {
  label?: string;
  previews: readonly Preview[];
  classes: { gallery: string; frame: string; image?: string; options: string; button?: string };
};

export function PluginGallery({ previews, classes, label = "Plugin screenshots" }: Props) {
  const [selected, setSelected] = useState<string>();
  const [failed, setFailed] = useState<string[]>([]);
  const available = previews.filter(item => !failed.includes(item.url));
  const current = available.find(item => item.url === selected) ?? available[0];
  if (!current) return null;

  return (
    <figure className={classes.gallery} aria-label={label}>
      <div className={classes.frame}>
        <img key={current.url} src={current.url} alt={current.alt} className={classes.image}
          onError={() => setFailed(previous => [...previous, current.url])} />
      </div>
      {available.length > 1 && (
        <figcaption className={classes.options}>
          {available.map((item, index) => (
            <button type="button" key={item.url} className={classes.button}
              aria-pressed={item === current} onClick={() => setSelected(item.url)}
              onKeyDown={event => {
                const count = available.length;
                const next = event.key === "ArrowRight" ? (index + 1) % count
                  : event.key === "ArrowLeft" ? (index + count - 1) % count
                  : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : undefined;
                if (next === undefined) return;
                event.preventDefault();
                setSelected(available[next].url);
                event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
              }}>
              {item.label}
            </button>
          ))}
        </figcaption>
      )}
    </figure>
  );
}
