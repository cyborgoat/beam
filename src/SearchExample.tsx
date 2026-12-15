import { Circle, BookOpen } from "lucide-react";
import type { ExamplePreview } from "./bindings";
import type { ReactNode } from "react";

export function SearchField({ children }: { children: ReactNode }) {
  return (
    <div className="search-field">
      <span className="search-logo" aria-hidden="true">
        <span className="search-logo-glyph" />
      </span>
      {children}
    </div>
  );
}

type Example = { input: string; description: ReactNode; preview?: ExamplePreview | null };

function Sample({ preview }: { preview: ExamplePreview }) {
  return (
    <div className={"example-result example-" + preview.kind}>
      {preview.kind === "task" && <Circle size={16} aria-hidden="true" />}
      {preview.kind === "excerpt" && <BookOpen size={16} aria-hidden="true" />}
      {preview.text}
    </div>
  );
}

export function SearchExamples({
  examples,
  installed = true,
  result,
  more = "More examples",
}: {
  examples: Example[];
  installed?: boolean;
  result?: ReactNode;
  more?: string;
}) {
  const [featured, ...others] = examples;
  if (!featured) return null;
  return (
    <section className="plugin-section search-examples">
      <h2 className="preferences-section-label">{installed ? "Try it in Beam" : "After installation"}</h2>
      <figure>
        <div className="launcher-shell">
          <SearchField>
            <span className="example-query" dir="auto">
              {featured.input}
            </span>
          </SearchField>
        </div>
        {result ?? (featured.preview && <Sample preview={featured.preview} />)}
        <figcaption>{featured.description}</figcaption>
      </figure>
      {others.length > 0 && (
        <section className="plugin-section">
          <h2 className="preferences-section-label">{more}</h2>
          <div className="preference-card">
            {others.map(({ input, description }, index) => (
              <div className="example-row" key={input + index}>
                <code>{input}</code>
                <span>{description}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}
