import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import { site } from "@/lib/site";
import "@/app/globals.css";
import type { Locale } from "@/lib/i18n";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  applicationName: "Beam",
};

export function SiteLayout({ children, locale }: { children: ReactNode; locale: Locale }) {
  return <html lang={locale}><body className="font-sans antialiased">{children}</body></html>;
}
