"use client";

import { useEffect, useState } from "react";
import { ArrowDownToLine, ArrowUpRight } from "lucide-react";
import { PlatformIcon, type Platform } from "@/components/platform-icon";

const releases = "https://github.com/x21labs/beam/releases";
const platforms: { title: Platform; detail: string; suffix: string }[] = [
  { title: "macOS", detail: "Apple silicon", suffix: "macos-arm64.dmg" },
  { title: "macOS", detail: "Intel", suffix: "macos-x64.dmg" },
  { title: "Windows", detail: "64-bit", suffix: "windows-x64.exe" },
];

interface Release {
  tag_name: string;
  assets: { name: string }[];
}

export function Downloads() {
  const [release, setRelease] = useState<Release>();

  useEffect(() => {
    const request = new AbortController();
    async function loadRelease() {
      try {
        const response = await fetch("https://api.github.com/repos/x21labs/beam/releases/latest", { signal: request.signal });
        if (!response.ok) return;
        const data: Release = await response.json();
        if (typeof data.tag_name === "string" && /^v\d+\.\d+\.\d+$/.test(data.tag_name) && Array.isArray(data.assets)) {
          setRelease(data);
        }
      } catch {
        // The GitHub release page stays available if the API is unreachable.
      }
    }
    void loadRelease();
    return () => request.abort();
  }, []);

  return (
    <>
      <ul className="grid gap-px overflow-hidden rounded-lg border border-border bg-border md:grid-cols-3">
        {platforms.map(({ title, detail, suffix }) => {
          const name = release && `Beam-${release.tag_name.slice(1)}-${suffix}`;
          const tag = release?.tag_name;
          const hasInstaller = name && release?.assets.some((asset) => asset?.name === name);
          const href = hasInstaller ? `${releases}/download/${tag}/${name}` : `${releases}/latest`;
          return (
            <li key={suffix} className="bg-background">
              <a href={href} aria-label={`${hasInstaller ? "Download Beam for" : "View Beam releases for"} ${title} ${detail}`} className="group flex min-h-28 items-center gap-4 px-5 py-5 hover:bg-muted focus-visible:-outline-offset-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted"><PlatformIcon platform={title} /></span>
                <span className="flex-1"><span className="block font-medium">{title}</span><span className="block text-sm text-muted-foreground">{detail}</span></span>
                {hasInstaller ? <ArrowDownToLine aria-hidden="true" size={18} /> : <ArrowUpRight aria-hidden="true" size={18} />}
              </a>
            </li>
          );
        })}
      </ul>
      <a href={releases} className="mt-5 inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">All releases on GitHub <ArrowUpRight aria-hidden="true" size={14} /></a>
    </>
  );
}
