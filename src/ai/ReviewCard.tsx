import { t } from "../i18n.ts";
import { useMemo, useState } from "react";
import { ArrowRight, ChevronRight, Circle, CircleCheck, TriangleAlert } from "lucide-react";
import type { ReviewField, ReviewSection, ToolReview } from "@beam/plugin-sdk";
import { diffLines, diffValues, expandedRows, fragments, previewRows, type Change } from "./reviewDiff";

export type ReviewEntry = {
  providerName: string; label: string; detail: string; review?: ToolReview;
  changeType: "create" | "update" | "delete";
};

function Sign({ kind }: { kind: Change }) {
  return <span className="review-sign">{kind !== "same" && <>
    <span aria-hidden>{kind === "add" ? "+" : "−"}</span>
    <span className="sr-only">{kind === "add" ? t("Added") : t("Removed")} </span>
  </>}</span>;
}

// A missing previous value on an update describes context, such as a destination folder.
function compare<T>(value: T, previous: T | undefined, empty: T, change?: ReviewEntry["changeType"]): [T, T] {
  if (previous !== undefined) return [previous, value];
  if (change === "create") return [empty, value];
  if (change === "delete") return [value, empty];
  return [value, value];
}

function TextPreview({ value, previous, change }: {
  value: string; previous?: string; change?: ReviewEntry["changeType"];
}) {
  const [full, setFull] = useState(false);
  const rows = useMemo(() => diffLines(...compare(value, previous, "", change)), [previous, value, change]);
  const { preview, expandable } = previewRows(rows);
  return <div className="review-diff">
    <div className="review-lines">
      {!rows.length && <div className="review-line">{t("Empty")}</div>}
      {(full ? expandedRows(rows) : preview).map((row, i) =>
        <div key={i} className="review-line" data-change={row.kind}>
          <Sign kind={row.kind}/>
          <span dir="auto">{fragments(row, full).map((part, j) =>
            part.changed ? <mark key={j}>{part.text}</mark> : part.text)}</span>
        </div>)}
    </div>
    {expandable && <button type="button" aria-expanded={full}
      onClick={() => setFull(!full)}>{full ? t("Show less") : t("Show full content")}</button>}
  </div>;
}

function FieldValue({ field }: { field: ReviewField }) {
  const { previous, value, color } = field;
  if (previous === undefined || previous === value)
    return <bdi className={color && "ext-text-" + color}>{value || t("None")}</bdi>;

  // Long or multiline fields benefit from the same word comparison as body text.
  if (Math.max(previous.length, value.length) > 80 || /[\r\n]/.test(previous + value))
    return <TextPreview previous={previous} value={value}/>;

  if (!previous) return <span className="review-result" data-change="add">
    <Sign kind="add"/><bdi>{value}</bdi>
  </span>;

  return <span className="review-transition">
    <span className="review-original"><span className="sr-only">{t("Before")} </span><bdi>{previous}</bdi></span>
    <span className="review-result" data-change={value ? "add" : "remove"}>
      <ArrowRight size={14} aria-hidden/>
      <span className="sr-only">{t("After")} </span><bdi>{value || t("Removed")}</bdi>
    </span>
  </span>;
}

function Section({ section, change }: { section: ReviewSection; change: ReviewEntry["changeType"] }) {
  switch (section.kind) {
    case "fields":
      return <dl className="review-fields">{section.fields.map((field, i) => <div key={i}>
        <dt>{field.label}</dt>
        <dd><FieldValue field={field}/></dd>
      </div>)}</dl>;
    case "text":
      return <TextPreview previous={section.previous} value={section.value} change={change}/>;
    case "tags": {
      const tags = diffValues(...compare(section.values, section.previous, [], change));
      return <div className="review-tags">
        {tags.length ? tags.map(({ value, kind }, index) =>
          <span key={index} data-change={kind}>
            {kind !== "same" && <Sign kind={kind}/>}<bdi>{value}</bdi>
          </span>) : t("None")}
      </div>;
    }
    case "list":
      return <ul className="review-list">{section.items.map((item, i) => {
        const Mark = item.checked ? CircleCheck : Circle;
        return <li key={i}>{item.checked === undefined ? <span aria-hidden>•</span> : <>
          <Mark size={13} aria-hidden /><span className="sr-only">{item.checked ? t("Checked ") : t("Unchecked ")}</span>
        </>}<span dir="auto">{item.label}</span></li>;
      })}</ul>;
  }
}

export function ReviewCard({ entry, single, chosen, toggle }: {
  entry: ReviewEntry; single: boolean; chosen: boolean; toggle?: () => void;
}) {
  const [expanded, setExpanded] = useState(single);
  const { review, changeType } = entry;
  const badge = changeType === "create" ? "add" : changeType === "delete" ? "remove" : "same";
  const action = review?.action ?? (changeType === "create" ? t("Create") : changeType === "delete" ? t("Delete") : t("Update"));
  const hasDetails = review ? !!review.sections?.length : !!entry.detail;
  const heading = <>
    <span className="review-heading">
      <span className="review-title">
        <strong dir="auto">{review?.title ?? entry.label}</strong>
        <span className="review-caption">
          {review && <><bdi>{entry.providerName}</bdi><span aria-hidden>·</span></>}
          <span className="review-operation" data-change={badge}>
            {badge !== "same" && <Sign kind={badge}/>}<bdi>{action}</bdi>
          </span>
        </span>
      </span>
      {!!review?.summary?.length && <span className="review-summary">{review.summary.join(" · ")}</span>}
    </span>
    {hasDetails && <ChevronRight size={15} aria-hidden />}
  </>;
  return <div className="agent-choice" data-skipped={!chosen || undefined}>
    {toggle && <input type="checkbox" aria-label={entry.label} checked={chosen} onChange={toggle} />}
    <div className="review-body">
      {hasDetails ? <button type="button" className="review-toggle" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{heading}</button> : heading}
      {review?.warnings?.map((warning, i) => <div key={i} className="review-warning">
        <TriangleAlert size={13} aria-hidden />{warning}
      </div>)}
      {expanded && hasDetails && <div className="review-sections">
        {review ? review.sections?.map((section, i) => <div key={i}>
          {section.title && <div className="review-section-title">{section.title}</div>}
          <Section section={section} change={entry.changeType} />
        </div>) : <TextPreview value={entry.detail} />}
      </div>}
    </div>
  </div>;
}
