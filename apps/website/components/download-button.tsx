"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { PlatformIcon, type Platform } from "@/components/platform-icon";
import { getInstallerUrl, useLatestRelease } from "@/lib/release";

type MacArch = "arm64" | "x64";

interface NavigatorUAData {
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }>;
}

function detectPlatform(): Platform | undefined {
  const { platform, userAgent, maxTouchPoints } = navigator;
  if (/Windows Phone|Android|iPhone|iPad|iPod/.test(userAgent)) return;
  if (/^Win/.test(platform) || /Windows NT/.test(userAgent)) return "Windows";
  if ((/^Mac/.test(platform) || /Macintosh/.test(userAgent)) && maxTouchPoints <= 1) return "macOS";
}

function detectMacArchFromWebGL(): MacArch | undefined {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") ?? canvas.getContext("experimental-webgl");
    if (!gl || !("getParameter" in gl)) return undefined;
    const context = gl as WebGLRenderingContext;
    const ext = context.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(
      (ext ? context.getParameter(ext.UNMASKED_RENDERER_WEBGL) : context.getParameter(context.RENDERER)) ?? "",
    );
    if (/apple/i.test(renderer)) return "arm64";
    if (/intel/i.test(renderer)) return "x64";
  } catch {
    // Ignore WebGL unavailability and default to Apple silicon.
  }
  return undefined;
}

const subscribe = () => () => {};
const serverPlatform = () => undefined;

export function DownloadButton({ navbar = false }: { navbar?: boolean }) {
  const platform = useSyncExternalStore(subscribe, detectPlatform, serverPlatform);
  const { release } = useLatestRelease();
  const [macArch, setMacArch] = useState<MacArch>("arm64");

  useEffect(() => {
    if (platform !== "macOS") return;
    let active = true;

    const uaData = (navigator as Navigator & { userAgentData?: NavigatorUAData }).userAgentData;
    if (uaData?.getHighEntropyValues) {
      void uaData
        .getHighEntropyValues(["architecture"])
        .then(({ architecture }) => {
          if (!active) return;
          if (architecture === "x86") {
            setMacArch("x64");
          } else if (architecture === "arm") {
            setMacArch("arm64");
          }
        })
        .catch(() => {
          if (!active) return;
          const fallback = detectMacArchFromWebGL();
          if (fallback) setMacArch(fallback);
        });
    } else {
      const fallback = detectMacArchFromWebGL();
      if (fallback) setMacArch(fallback);
    }

    return () => {
      active = false;
    };
  }, [platform]);

  const label = platform ? `Download for ${platform}` : "Download Beam";
  const suffix =
    platform === "Windows" ? "windows-x64.exe" : platform === "macOS" ? `macos-${macArch}.dmg` : undefined;
  const href = suffix ? getInstallerUrl(release, suffix, true).href : "/#download";
  const appearance = navbar
    ? "min-h-10 border border-border bg-background px-4 hover:bg-muted"
    : "min-h-12 bg-primary px-5 text-primary-foreground hover:bg-neutral-800";

  return (
    <a
      href={href}
      aria-label={label}
      className={`inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black [&_svg]:size-4 ${appearance}`}
    >
      <PlatformIcon platform={platform} />
      {navbar ? "Download" : label}
    </a>
  );
}
