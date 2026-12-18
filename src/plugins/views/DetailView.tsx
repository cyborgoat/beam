import type { ActionItem, DetailView } from "@beam/plugin-sdk";
import { Content, AttachmentList } from "../components/Content";
import { Status } from "../components/ViewTools";

export function DetailBody({
  view,
  openLink,
  onAction,
}: {
  view: DetailView;
  openLink?: (url: string) => void;
  onAction: (action: ActionItem) => void;
}) {
  return (
    <div className="ext-scroll ext-detail">
      <div className="ext-detail-meta" data-style={view.metadataStyle}>
        {view.metadata.map((item) => (
          <div key={item.label} className="ext-detail-meta-item">
            <span className="ext-detail-meta-label">{item.label}</span>
            <strong className={item.color ? `ext-text-${item.color}` : undefined}>{item.value}</strong>
          </div>
        ))}
      </div>

      {view.status ? <Status status={view.status} /> : <Content view={view} openLink={openLink} />}
      {view.attachments && <AttachmentList attachments={view.attachments} onAction={onAction} />}
    </div>
  );
}
