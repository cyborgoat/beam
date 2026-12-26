import { t } from "../i18n.ts";
import { Check, LoaderCircle } from "lucide-react";
import { formatBytes } from "../formatBytes";
import type { Transfer } from "./usePlugins";

export function DownloadStatus({ transfers }: { transfers: Transfer[] }) {
  const visible = transfers.filter(t => !["finished", "failed"].includes(t.progress.stage));
  if (!visible.length) return null;
  const batch = transfers.filter(t => t.batch);
  const queued = visible.filter(t => t.progress.stage === "queued");
  const running = visible.filter(t => t.progress.stage !== "queued");
  const counts = [
    batch.length > 1 && t("{0} of {1} updates processed", batch.filter(t => t.progress.stage === "finished").length, batch.length),
    queued.length === 1 ? t("Queued · {0}", queued[0].entry.name) : queued.length > 1 && t("{0} queued", queued.length),
  ].filter(Boolean).join(" · ");
  return <div className="download-status">
    {counts && <small role="status" title={queued.map(t => t.entry.name).join(", ")}>{counts}</small>}
    {running.map(transfer => <DownloadRow key={transfer.entry.id} transfer={transfer} />)}
  </div>;
}

function DownloadRow({ transfer }: { transfer: Transfer }) {
  const { entry, progress } = transfer;
  if (progress.stage === "finished" || progress.stage === "failed" || progress.stage === "queued") return null;
  const { name } = entry;
  const update = entry.action === "Update";
  const labels = {
    connecting: t("Connecting to registry for {0}…", name),
    downloading: t("Downloading {0}", name),
    verifying: t("Verifying {0}…", name),
    installing: `${update ? "Updating" : "Installing"} ${name}…`,
    complete: `${name} ${update ? "updated" : "installed"}`,
  };
  const label = labels[progress.stage];
  const download = progress.stage === "downloading" ? progress : undefined;
  const percent = download?.total ? Math.min(100, Math.floor(100 * download.received / download.total)) : undefined;
  const value = download || progress.stage === "connecting" ? percent : 100;

  return <div>
    <div className="download-summary">
      {progress.stage === "complete" ? <Check size={15}/> : <LoaderCircle className="spin" size={15}/>}
      <span role="status">{label}</span>
      {download && <small>{formatBytes(download.received)}
        {download.total ? ` / ${formatBytes(download.total)} · ${percent}%` : ""}</small>}
    </div>
    <div className="download-track" role="progressbar" aria-label={label} aria-valuenow={value}>
      <div style={{ width: value === undefined ? undefined : `${value}%` }}/>
    </div>
  </div>;
}
