"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { RELEASES_URL, useLatestRelease } from "@/lib/release";

export function VersionBadge({ locale = "en", prefix }: LanguageProps & { prefix?: string }) {
  const t = translator(locale);
  const { release, version } = useLatestRelease();
  return (
    <a
      href={release ? `${RELEASES_URL}/tag/${version}` : `${RELEASES_URL}/latest`}
      className="version-badge"
      aria-label={t("Beam latest release {0}", version)}
    >
      {prefix ? `${prefix} ` : ""}{version}
    </a>
  );
}
