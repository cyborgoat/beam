"use client";

import { useEffect, useState } from "react";

export const LATEST_VERSION_FALLBACK = "v0.1.3";
export const RELEASES_URL = "https://github.com/x21labs/beam/releases";
const CDN_MANIFEST_URL = "/downloads/latest.json";
const GITHUB_LATEST_RELEASE_URL = "https://api.github.com/repos/x21labs/beam/releases/latest";

export interface Release {
  tag_name: string;
  assets: { name: string }[];
  source: "cdn" | "github";
}

export function getInstallerUrl(release: Release | undefined, suffix: string, fallbackToDirect = false): {
  href: string;
  hasInstaller: boolean;
} {
  if (release) {
    const name = `Beam-${release.tag_name.slice(1)}-${suffix}`;
    const hasInstaller = release.assets.some((asset) => asset?.name === name);
    if (hasInstaller) {
      const href =
        release.source === "cdn"
          ? `/downloads/${release.tag_name}/${name}`
          : `${RELEASES_URL}/download/${release.tag_name}/${name}`;
      return { href, hasInstaller: true };
    }
    return {
      href: `${RELEASES_URL}/latest`,
      hasInstaller: false,
    };
  }
  if (fallbackToDirect) {
    return {
      href: `/downloads/latest/${suffix}`,
      hasInstaller: true,
    };
  }
  return {
    href: `${RELEASES_URL}/latest`,
    hasInstaller: false,
  };
}

let cachedRelease: Release | undefined;
let inflight: Promise<Release | undefined> | undefined;

async function fetchReleaseFrom(url: string, source: "cdn" | "github"): Promise<Release | undefined> {
  try {
    const response = await fetch(url);
    if (!response.ok) return undefined;
    const data: Partial<Release> = await response.json();
    if (typeof data.tag_name === "string" && /^v\d+\.\d+\.\d+$/.test(data.tag_name) && Array.isArray(data.assets)) {
      return {
        tag_name: data.tag_name,
        assets: data.assets,
        source,
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function fetchLatestRelease(): Promise<Release | undefined> {
  if (cachedRelease) return Promise.resolve(cachedRelease);
  if (!inflight) {
    inflight = fetchReleaseFrom(CDN_MANIFEST_URL, "cdn")
      .then((cdnRelease) => cdnRelease ?? fetchReleaseFrom(GITHUB_LATEST_RELEASE_URL, "github"))
      .then((release) => {
        if (release) cachedRelease = release;
        return release;
      });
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
