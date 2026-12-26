import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import type { Transfer } from "./usePlugins";

export function DownloadStatus({ transfer, children }: { transfer?: Transfer; children: ReactNode }) {
  if (!transfer) return children;
  const { entry, progress } = transfer;
  if (progress.stage === "finished" || progress.stage === "failed") return children;

  let percent: number | undefined;
  if (progress.stage === "queued" || progress.stage === "connecting") {
    percent = 0;
  } else if (progress.stage === "downloading") {
    if (progress.total) percent = Math.min(100, Math.floor(100 * progress.received / progress.total));
  } else {
    percent = 100;
  }

  return <span className="download-status" role="progressbar" aria-label={entry.name} aria-valuenow={percent}>
    <LoaderCircle className="spin" size={14} aria-hidden />
    {percent !== undefined && `${percent}%`}
  </span>;
}
