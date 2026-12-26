import { t } from "../i18n.ts";
import { useState } from "react";
import { ArrowRight, ChevronRight, Circle, CircleCheck, TriangleAlert } from "lucide-react";
import type { ReviewSection, ToolReview } from "@beam/plugin-sdk";

export type ReviewEntry = { providerName: string; label: string; detail: string; review?: ToolReview };

function TextPreview({ value }: { value: string }) {
  const [full, setFull] = useState(false);
  const preview = value.split("\n", 5).join("\n").slice(0, 320);
  return <div className="review-text">
    <div dir="auto">{full ? value : preview || t("Empty")}{!full && preview.length < value.length && "…"}</div>
    {preview.length < value.length && <button type="button" aria-expanded={full}
      onClick={() => setFull(!full)}>{full ? t("Show less") : t("Show full content")}</button>}
  </div>;
}

function Tags({ values }: { values: string[] }) {
  return values.length ? <span className="review-tags">
    {values.map((tag, index) => <span key={index} dir="auto">{tag}</span>)}
  </span> : <span>{t("None")}</span>;
}

function Section({ section }: { section: ReviewSection }) {
  switch (section.kind) {
    case "fields":
      return <dl className="review-fields">{section.fields.map((field, i) => <div key={i}>
        <dt>{field.label}</dt>
        <dd>{field.previous !== undefined && <>
          <span className="review-previous"><span className="sr-only">{t("Before")} </span>{field.previous || t("None")}</span>
          <ArrowRight size={13} aria-hidden /><span className="sr-only">{t("After")} </span>
        </>}<span className={field.color && "ext-text-" + field.color} dir="auto">{field.value || t("None")}</span></dd>
      </div>)}</dl>;
    case "text":
      return <>
        {section.previous !== undefined && <>
          <div className="review-caption">{t("Before")}</div>
          <TextPreview value={section.previous} />
          <div className="review-caption">{t("After")}</div>
        </>}
        <TextPreview value={section.value} />
      </>;
    case "tags":
      return <div className="review-tag-change">
        {section.previous && <>
          <span className="sr-only">{t("Before")} </span><Tags values={section.previous} />
          <ArrowRight size={13} aria-hidden /><span className="sr-only">{t("After")} </span>
        </>}
        <Tags values={section.values} />
      </div>;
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
  const { review } = entry;
  const hasDetails = review ? !!review.sections?.length : !!entry.detail;
  const heading = <>
    <span className="review-heading">
      {review && <span className="review-caption">{entry.providerName} · {review.action}</span>}
      <strong dir="auto">{review?.title ?? entry.label}</strong>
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
          <Section section={section} />
        </div>) : <TextPreview value={entry.detail} />}
      </div>}
    </div>
  </div>;
}
