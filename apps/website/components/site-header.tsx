import Image from "next/image";
import { TriangleAlert } from "lucide-react";
import { MainNavigation } from "@/components/main-navigation";
import { installGuidePath } from "@/lib/site";

export function SiteHeader() {
  return (
    <>
      <aside aria-label="Development notice" className="border-b border-amber-200 bg-amber-50 text-amber-950">
        <div className="site-wrap flex items-baseline justify-center gap-2 py-2.5 text-sm">
          <TriangleAlert size={15} aria-hidden="true" className="shrink-0 self-start mt-0.5" />
          <p>
            <strong className="font-semibold">Beam is under development.</strong>{" "}
            The Mac app isn’t notarized and the Windows installer is unsigned.{" "}
            <a href={installGuidePath} className="whitespace-nowrap font-medium underline underline-offset-3">Installation guide</a>
          </p>
        </div>
      </aside>
      <header className="site-header">
        <div className="site-wrap flex h-16 items-center justify-between gap-3">
          <a href="/" className="flex items-center gap-2 text-[1.125rem] font-semibold tracking-tight">
            <Image src="/beam-icon.png" width={28} height={28} alt="" /> Beam
          </a>
          <MainNavigation />
        </div>
      </header>
    </>
  );
}
