import { createRoot } from "react-dom/client";
import { useState } from "react";
import { ConfirmDialog } from "../ui/controls";
import "./review.css";

type Review = {
  title: string;
  description: string;
  confirm: string;
  danger?: boolean;
  entries?: { label: string; detail: string }[];
  text?: string;
};

function Prompt({ review, done }: { review: Review; done: (choice: number[]) => void }) {
  const [chosen, select] = useState(() => review.entries?.map(() => true) ?? [true]);
  const selected = chosen.flatMap((yes, i) => (yes ? [i] : []));
  return (
    <ConfirmDialog
      title={review.title}
      description={review.description}
      confirmLabel={review.confirm + (review.entries ? " (" + selected.length + ")" : "")}
      neutral={!review.danger}
      confirmDisabled={!selected.length}
      onConfirm={() => done(selected)}
      onCancel={() => done([])}
    >
      <div className="agent-review">
        {review.text && <pre>{review.text}</pre>}
        {review.entries?.map(({ label, detail }, index) => (
          <div className="agent-choice" key={index}>
            <input
              type="checkbox"
              aria-label={label}
              checked={chosen[index]}
              onChange={() => select((items) => items.map((v, i) => (i === index ? !v : v)))}
            />
            <details>
              <summary>{label}</summary>
              <pre>{detail}</pre>
            </details>
          </div>
        ))}
      </div>
    </ConfirmDialog>
  );
}

// One host-owned modal at a time, even when multiple chat tabs are active.
let queue = Promise.resolve();
export function ask(review: Review, signal: AbortSignal): Promise<number[]> {
  const next = queue.then(
    () =>
      new Promise<number[]>((resolve) => {
        if (signal.aborted) return resolve([]);
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        let closed = false;
        function cancel() {
          done([]);
        }
        function done(choice: number[]) {
          if (closed) return;
          closed = true;
          signal.removeEventListener("abort", cancel);
          root.unmount();
          container.remove();
          resolve(choice);
        }
        signal.addEventListener("abort", cancel, { once: true });
        root.render(<Prompt review={review} done={done} />);
      }),
  );
  queue = next.then(
    () => {},
    () => {},
  );
  return next;
}
