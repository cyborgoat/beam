import { IconBrandAppleFilled, IconBrandWindows } from "@tabler/icons-react";
import { ArrowDownToLine } from "lucide-react";

export type Platform = "macOS" | "Windows";

export function PlatformIcon({ platform }: { platform?: Platform }) {
  const Icon = platform === "macOS" ? IconBrandAppleFilled : platform === "Windows" ? IconBrandWindows : ArrowDownToLine;
  return <Icon size={18} aria-hidden="true" />;
}
