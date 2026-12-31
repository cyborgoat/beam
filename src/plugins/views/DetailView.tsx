import type { ActionItem, DetailView } from "@beam/plugin-sdk";
import { Content, AttachmentList } from "../components/Content";
import { resolveIconGlyph } from "../../PluginIcon";
import { InlineAction } from "../components/InlineAction";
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
  const layout = view.composition;
  if (layout || (view.metadata.length && view.metadataStyle !== "inline")) {
    const Icon = resolveIconGlyph(layout?.icon);
    const centered = layout?.kind === "centered";
    return <div className="ext-scroll ext-record" data-centered={centered || undefined}
      data-sensitive={view.sensitiveSession || undefined}>
      {layout && <header>
        <Icon aria-hidden="true" size={centered ? 25 : 22} strokeWidth={1.6} />
        <div><h2>{view.title}</h2>{view.subtitle && <span>{view.subtitle}</span>}</div>
        {layout.actions?.map(action => <InlineAction key={action.id} action={action} run={onAction} />)}
      </header>}
      <dl data-default={!layout || undefined}>{view.metadata.map((field, index) =>
        <div key={field.label + index} className="ext-record-field">
          <dt className={centered ? "sr-only" : undefined}>{field.label}</dt>
          <dd data-mono={field.monospace || undefined} data-selectable={field.selectable || undefined} dir="auto"
            className={field.color ? "ext-text-" + field.color : undefined}>{field.value}</dd>
          {!!field.actions?.length && <dd className="ext-record-actions">{field.actions.map(action =>
            <InlineAction key={action.id} action={action} run={onAction} />)}</dd>}
        </div>
      )}</dl>
      {view.status ? <Status status={view.status} /> : <Content view={view} openLink={openLink} />}
      {view.attachments && <AttachmentList attachments={view.attachments} onAction={onAction} />}
      {layout?.footnote && <small>{layout.footnote}</small>}
    </div>;
  }
  return (
    <div className="ext-scroll ext-detail">
      <div className="ext-detail-meta" data-style={view.metadataStyle} data-sensitive={view.sensitiveSession || undefined}>
        {view.metadata.map((item) => (
          <div key={item.label} className="ext-detail-meta-item">
            <span className="ext-detail-meta-label">{item.label}</span>
            <strong className={item.color ? `ext-text-${item.color}` : undefined}>{item.value}</strong>
          </div>
        ))}
      </div>

      {view.status ? <Status status={view.status} /> : <Content view={view} openLink={openLink}
        documentPreview={view.bodyFormat === "markdown" && !!view.tab} />}
      {view.attachments && <AttachmentList attachments={view.attachments} onAction={onAction} />}
    </div>
  );
}
