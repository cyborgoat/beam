"use client";

import { useEffect, useState } from "react";

export const LATEST_VERSION_FALLBACK = "v0.1.3";
export const RELEASES_URL = "https://github.com/x21labs/beam/releases";

export function getInstallerUrl(release: Release | undefined, suffix: string, fallbackToDirect = false): {
  href: string;
  hasInstaller: boolean;
} {
  if (release) {
    const name = `Beam-${release.tag_name.slice(1)}-${suffix}`;
    const hasInstaller = release.assets.some((asset) => asset?.name === name);
    return {
      href: hasInstaller ? `${RELEASES_URL}/download/${release.tag_name}/${name}` : `${RELEASES_URL}/latest`,
      hasInstaller,
    };
  }
  if (fallbackToDirect) {
    const name = `Beam-${LATEST_VERSION_FALLBACK.slice(1)}-${suffix}`;
    return {
      href: `${RELEASES_URL}/download/${LATEST_VERSION_FALLBACK}/${name}`,
      hasInstaller: true,
    };
  }
  return {
    href: `${RELEASES_URL}/latest`,
    hasInstaller: false,
  };
}

export interface Release {
  tag_name: string;
  assets: { name: string }[];
}

let cachedRelease: Release | undefined;
let inflight: Promise<Release | undefined> | undefined;

function fetchLatestRelease(): Promise<Release | undefined> {
  if (cachedRelease) return Promise.resolve(cachedRelease);
  if (!inflight) {
    inflight = fetch("https://api.github.com/repos/x21labs/beam/releases/latest")
      .then(async (response) => {
        if (!response.ok) return undefined;
        const data: Release = await response.json();
        if (typeof data.tag_name === "string" && /^v\d+\.\d+\.\d+$/.test(data.tag_name) && Array.isArray(data.assets)) {
          cachedRelease = data;
          return data;
        }
        return undefined;
      })
      .catch(() => undefined);
  }
  return inflight;
}

export function useLatestRelease() {
  const [release, setRelease] = useState<Release | undefined>(cachedRelease);

  useEffect(() => {
    let active = true;
    void fetchLatestRelease().then((data) => {
      if (active && data) setRelease(data);
    });
    return () => {
      active = false;
    };
  }, []);

  return {
    release,
    version: release?.tag_name ?? LATEST_VERSION_FALLBACK,
  };
}
