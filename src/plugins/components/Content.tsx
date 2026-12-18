import type { DetailAttachment, RichContent } from "@beam/plugin-sdk";
import { ExternalLink, FolderOpen, Link2, Paperclip } from "lucide-react";
import { lazy, Suspense } from "react";
import type { Run } from "./ViewTools";

const RichBody = lazy(() => import("./RichBody"));

export function Content({ view, openLink }: { view: RichContent; openLink?: (url: string) => void }) {
  if (!view.body) return null;
  if (view.bodyFormat !== "markdown" && view.bodyFormat !== "code") {
    return <div className="ext-detail-body">{view.body}</div>;
  }
  if (view.body.length > 262144 || new TextEncoder().encode(view.body).length > 262144) {
    return <p role="alert">Content exceeds 256 KiB. Open a smaller section.</p>;
  }
  return <Suspense fallback={<p role="status">Loading…</p>}>
    <RichBody view={view} openLink={openLink} />
  </Suspense>;
}

export function AttachmentList({ attachments, onAction }: { attachments: DetailAttachment[]; onAction: Run }) {
  return attachments.length > 0 && (
    <div className="ext-detail-attachments">
      <div className="ext-section-label">Attachments ({attachments.length})</div>
      {attachments.map((att) => (
        <div key={att.id} className="ext-detail-attachment-row">
          {att.kind === "url" ? (
            <Link2 size={14} aria-hidden="true" />
          ) : (
            <Paperclip size={14} aria-hidden="true" />
          )}
          <div className="ext-detail-attachment-info">
            <strong>{att.name}</strong>
            {att.meta && <span>{att.meta}</span>}
          </div>
          <div className="ext-detail-attachment-actions">
            <button
              type="button"
              className="toolbar-button"
              onClick={() =>
                onAction({
                  id: att.openActionId,
                  label: "Open",
                  payload:
                    att.kind === "url"
                      ? { attachmentId: att.id, url: att.meta }
                      : { attachmentId: att.id, fileId: att.id },
                })
              }
            >
              <ExternalLink size={12} /> Open
            </button>
            {att.revealActionId && (
              <button
                type="button"
                className="toolbar-button"
                onClick={() =>
                  onAction({
                    id: att.revealActionId!,
                    label: "Reveal",
                    payload: { attachmentId: att.id, fileId: att.id },
                  })
                }
              >
                <FolderOpen size={12} /> Reveal
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
