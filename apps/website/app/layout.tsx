import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./globals.css";

const title = "Beam — A keyboard-first desktop launcher";
const description = "Find and open apps, files, folders, terminals, and the web from one search bar on any screen or Space. Free and open source for macOS and Windows.";

export const metadata: Metadata = {
  metadataBase: new URL("https://beam.x21labs.com"),
  title,
  description,
  alternates: { canonical: "/" },
  openGraph: {
    title,
    description,
    url: "/",
    siteName: "Beam",
    type: "website",
    images: [{ url: "/social.png", width: 1200, height: 630, alt: "Beam desktop launcher" }],
  },
  twitter: { card: "summary_large_image", title, description, images: ["/social.png"] },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body className="font-sans antialiased">{children}</body></html>;
}
