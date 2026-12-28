import { t } from "../../i18n.ts";
import type { DetailAttachment, RichContent } from "@beam/plugin-sdk";
import { ExternalLink, FolderOpen, Link2, LoaderCircle, Paperclip } from "lucide-react";
import { lazy, Suspense } from "react";
import type { Run } from "./ViewTools";

const RichBody = lazy(() => import("./RichBody"));

export type ContentProps = {
  view: RichContent;
  openLink?: (url: string) => void;
  citations?: { label: string; url: string }[];
};

export function Content({ view, openLink, citations, documentPreview }: ContentProps & { documentPreview?: boolean }) {
  if (!view.body) return null;
  if (view.bodyFormat !== "markdown" && view.bodyFormat !== "code") {
    return <div className="ext-detail-body">{view.body}</div>;
  }
  if (view.body.length > 262144 || new TextEncoder().encode(view.body).length > 262144) {
    return <p role="alert">{t("Content exceeds 256 KiB. Open a smaller section.")}</p>;
  }
  const loading = documentPreview
    ? <div className="ext-markdown-loading" role="status" aria-label={t("Loading…")}>
        <LoaderCircle className="spin" size={22} aria-hidden="true" />
      </div>
    : <p role="status">{t("Loading…")}</p>;
  return <Suspense fallback={loading}>
    <RichBody view={view} openLink={openLink} citations={citations} />
  </Suspense>;
}

export function AttachmentList({ attachments, onAction }: { attachments: DetailAttachment[]; onAction: Run }) {
  return attachments.length > 0 && (
    <div className="ext-detail-attachments">
      <div className="ext-section-label">{t("Attachments (")}{attachments.length})</div>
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
                  label: t("Open"),
                  payload:
                    att.kind === "url"
                      ? { attachmentId: att.id, url: att.meta }
                      : { attachmentId: att.id, fileId: att.id },
                })
              }
            >
              <ExternalLink size={12} /> {t("Open")} </button>
            {att.revealActionId && (
              <button
                type="button"
                className="toolbar-button"
                onClick={() =>
                  onAction({
                    id: att.revealActionId!,
                    label: t("Reveal"),
                    payload: { attachmentId: att.id, fileId: att.id },
                  })
                }
              >
                <FolderOpen size={12} /> {t("Reveal")} </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
