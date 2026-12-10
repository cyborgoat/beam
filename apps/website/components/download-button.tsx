"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { PlatformIcon, type Platform } from "@/components/platform-icon";

function detectPlatform(): Platform | undefined {
  const { platform, userAgent, maxTouchPoints } = navigator;
  if (/Windows Phone|Android|iPhone|iPad|iPod/.test(userAgent)) return;
  if (/^Win/.test(platform) || /Windows NT/.test(userAgent)) return "Windows";
  if ((/^Mac/.test(platform) || /Macintosh/.test(userAgent)) && maxTouchPoints <= 1) return "macOS";
}

const subscribe = () => () => {};
const serverPlatform = () => undefined;

export function DownloadButton({ navbar = false }: { navbar?: boolean }) {
  const platform = useSyncExternalStore(subscribe, detectPlatform, serverPlatform);
  const label = platform ? `Download for ${platform}` : "Download Beam";

  return (
    <Button asChild size={navbar ? "default" : "lg"} className={navbar ? undefined : "bg-white text-neutral-950 hover:bg-neutral-200 focus-visible:outline-white"}>
      <a href="#download" aria-label={label}>
        <PlatformIcon platform={platform} />
        {navbar ? <><span className="sm:hidden">Download</span><span className="hidden sm:inline">{label}</span></> : label}
      </a>
    </Button>
  );
}
