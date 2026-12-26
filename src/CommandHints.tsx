import { t } from "./i18n.ts";
import type { ReactNode } from "react";
import type { ExamplePreview } from "./bindings";

type Hint = { input: string; description: ReactNode; preview?: ExamplePreview | null };

export function CommandHints({ examples, installed = true }: { examples: Hint[]; installed?: boolean }) {
  if (!examples.length) return null;
  return (
    <section className="plugin-section command-hints">
      <h2 className="preferences-section-label">{installed ? t("Try it in Beam") : t("After installation")}</h2>
      <dl className="preference-card">
        {examples.map(({ input, description, preview }, index) => (
          <div key={input + index}>
            <dt><code dir="auto">{input}</code></dt>
            <dd>
              {description}
              {preview && !input.includes(preview.text) && <span> → {preview.text}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
