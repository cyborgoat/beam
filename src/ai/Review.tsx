import { t } from "../i18n.ts";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { ConfirmDialog } from "../ui/controls";
import { ReviewCard, type ReviewEntry } from "./ReviewCard";
import "./review.css";

type Review = {
  title: string;
  description: string;
  confirm: string;
  danger?: boolean;
  skip?: boolean;
  entries?: ReviewEntry[];
  text?: string;
};

function Prompt({ review, done }: { review: Review; done: (choice: number[]) => void }) {
  const [chosen, select] = useState(() => review.entries?.map(() => true) ?? [true]);
  const selected = chosen.flatMap((yes, i) => (yes ? [i] : []));
  const single = chosen.length === 1;
  return (
    <ConfirmDialog
      title={review.title}
      description={review.description}
      confirmLabel={review.confirm + (single ? "" : " (" + selected.length + ")")}
      cancelLabel={review.skip ? t("Skip") : undefined}
      initialFocus={review.skip ? "cancel" : undefined}
      neutral={!review.danger}
      confirmDisabled={!selected.length}
      onConfirm={() => done(selected)}
      onCancel={() => done([])}
    >
      <div className="agent-review">
        {review.text && <div className="review-text">{review.text}</div>}
        {review.entries?.map((entry, index) => (
          <ReviewCard key={index} entry={entry} single={single} chosen={chosen[index]}
            toggle={single ? undefined :
              () => select(items => items.map((v, i) => i === index ? !v : v))} />
        ))}
      </div>
    </ConfirmDialog>
  );
}

// One host-owned modal at a time, even when multiple chat tabs are active.
let queue = Promise.resolve();
export function ask(review: Review, signal: AbortSignal): Promise<number[]> {
  return enqueue<number[]>(signal, [], done => <Prompt review={review} done={done} />);
}

export function enqueue<T>(signal: AbortSignal, cancelled: T, render: (done: (choice: T) => void) => React.ReactNode): Promise<T> {
  const next = queue.then(
    () =>
      new Promise<T>((resolve) => {
        if (signal.aborted) return resolve(cancelled);
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        let closed = false;
        function cancel() {
          done(cancelled);
        }
        function done(choice: T) {
          if (closed) return;
          closed = true;
          signal.removeEventListener("abort", cancel);
          root.unmount();
          container.remove();
          resolve(choice);
        }
        signal.addEventListener("abort", cancel, { once: true });
        root.render(render(done));
      }),
  );
  queue = next.then(
    () => {},
    () => {},
  );
  return next;
}
