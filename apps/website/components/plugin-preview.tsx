"use client";

import { useState } from "react";
import type { SitePlugin } from "@/lib/plugins";

export function PluginPreview({ previews }: Pick<SitePlugin, "previews">) {
  const [index, setIndex] = useState(0);
  const preview = previews[index];
  if (!preview) return null;
  const native = preview.url.startsWith("/builtins/");
  return (
    <figure className="mt-8">
      <div className={"launcher-stage px-3 sm:px-12 " + (native ? "py-5 sm:py-9" : "pt-5 sm:pt-10")}>
        <img
          className={
            native
              ? "h-auto max-h-[580px] max-w-full drop-shadow-2xl"
              : "w-full max-w-[696px] drop-shadow-2xl"
          }
          alt={preview.alt}
          src={preview.url}
        />
      </div>
      {previews.length > 1 && (
        <figcaption className="mt-3 flex flex-wrap justify-center gap-1">
          {previews.map((item, position) => (
            <button
              key={item.url}
              aria-pressed={position === index}
              onClick={() => setIndex(position)}
              className="cursor-pointer rounded-md px-3 py-2 text-sm text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
            >
              {item.label}
            </button>
          ))}
        </figcaption>
      )}
    </figure>
  );
}
