import { useId, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { t } from "../i18n";
import { Button, Input } from "../ui/controls";
import type { ScopeQuestion } from "./broker";

export function ScopePrompt({ question, autoFocus }: { question: ScopeQuestion; autoFocus: boolean }) {
  const label = useId();
  const [choice, setChoice] = useState(question.draft);
  const [expanded, setExpanded] = useState(false);
  const pinned = question.more.filter(source => choice.sources.includes(source.id));
  const Chevron = expanded ? ChevronUp : ChevronDown;
  // A conversation can be hidden while the broker waits for its answer.
  function change(next: typeof choice) {
    question.draft = next;
    setChoice(next);
  }
  function option({ id, name }: ScopeQuestion["options"][number]) {
    return <label key={id}>
      <input type="checkbox" checked={choice.sources.includes(id)}
        onChange={event => change({ ...choice, sources: event.target.checked
          ? [...choice.sources, id] : choice.sources.filter(item => item !== id) })} />
      <span dir="auto">{name}</span>
    </label>;
  }
  return <form className="ext-scope" aria-labelledby={label} onSubmit={event => {
    event.preventDefault();
    if (choice.sources.length) question.answer(choice);
  }}>
    <strong id={label} dir="auto">{question.text}</strong>
    <div className="ext-scope-options">
      {question.options.map(option)}
      {!expanded && pinned.map(option)}
      {(expanded || pinned.length < question.more.length) && <button type="button" className="text-button"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? t("Show less") : t("More sources")} <Chevron size={13} aria-hidden />
      </button>}
    </div>
    {expanded && <div className="ext-scope-options">{question.more.map(option)}</div>}
    <Input autoFocus={autoFocus} aria-label={t("Optional details")} placeholder={t("Optional details…")} maxLength={1000}
      value={choice.detail} dir="auto" onChange={event => change({ ...choice, detail: event.target.value })} />
    <div className="ext-scope-actions">
      <Button type="button" variant="ghost" onClick={() => question.answer({ ...choice, sources: [] })}>{t("Just answer")}</Button>
      <Button type="submit" disabled={!choice.sources.length}>{t("Continue")}</Button>
    </div>
  </form>;
}
