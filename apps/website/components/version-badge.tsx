"use client";

import { RELEASES_URL, useLatestRelease } from "@/lib/release";

export function VersionBadge({ prefix }: { prefix?: string }) {
  const { version } = useLatestRelease();
  return (
    <a
      href={`${RELEASES_URL}/tag/${version}`}
      className="version-badge"
      aria-label={`Beam latest release ${version}`}
    >
      {prefix ? `${prefix} ` : ""}{version}
    </a>
  );
}
