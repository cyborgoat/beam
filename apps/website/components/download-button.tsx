"use client";

import { localizedPath, translator, type LanguageProps } from "@/lib/i18n";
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
    if (/apple m\d+/i.test(renderer)) return "arm64";
    if (/intel/i.test(renderer)) return "x64";
  } catch {
    // Leave the choice to the visitor when WebGL is unavailable.
  }
  return undefined;
}

const subscribe = () => () => {};
const serverPlatform = () => undefined;

export function DownloadButton({ locale = "en", navbar = false }: LanguageProps & { navbar?: boolean }) {
  const t = translator(locale);
  const platform = useSyncExternalStore(subscribe, detectPlatform, serverPlatform);
  const { release } = useLatestRelease();
  const [macArch, setMacArch] = useState<MacArch>();

  useEffect(() => {
    if (platform !== "macOS") return;
    let active = true;

    const uaData = (navigator as Navigator & { userAgentData?: NavigatorUAData }).userAgentData;
    void (async () => {
      const hints = await uaData?.getHighEntropyValues?.(["architecture"]).catch(() => undefined);
      if (!active) return;
      if (hints?.architecture === "x86") setMacArch("x64");
      else if (hints?.architecture === "arm") setMacArch("arm64");
      else setMacArch(detectMacArchFromWebGL());
    })();

    return () => {
      active = false;
    };
  }, [platform]);

  const label = platform ? t("Download for {0}", platform) : t("Download Beam");
  const suffix =
    platform === "Windows" ? "windows-x64.exe" : platform === "macOS" && macArch ? `macos-${macArch}.dmg` : undefined;
  const href = suffix ? getInstallerUrl(release, suffix, true).href : localizedPath("/#download", locale);
  const appearance = navbar
    ? "nav-download min-h-10 border border-border bg-background px-4 hover:bg-muted"
    : "min-h-12 bg-primary px-5 text-primary-foreground hover:bg-neutral-800";

  return (
    <a
      href={href}
      aria-label={label}
      className={`inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black [&_svg]:size-4 ${appearance}`}
    >
      <PlatformIcon platform={platform} />
      {navbar ? t("Download") : label}
    </a>
  );
}
