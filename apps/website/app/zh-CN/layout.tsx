import type { ReactNode } from "react";
import { SiteLayout } from "@/components/site-layout";

export { metadata } from "@/components/site-layout";

export default function RootLayout({ children }: { children: ReactNode }) {
  return <SiteLayout locale="zh-CN">{children}</SiteLayout>;
}
