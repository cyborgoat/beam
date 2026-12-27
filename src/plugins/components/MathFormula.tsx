import { memo, useLayoutEffect, useRef } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { t } from "../../i18n.ts";
import { CopyButton } from "./ReaderControls";

export default memo(function MathFormula({ source, display }: { source: string; display: boolean }) {
  const root = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = root.current!;
    try {
      katex.render(source, node, {
        displayMode: display, trust: false, strict: "error", throwOnError: true,
        maxSize: 20, maxExpand: 500, output: "htmlAndMathml",
      });
    } catch {
      node.textContent = source;
    }
  }, [source, display]);

  const formula = <span className="reader-formula" ref={root}/>;
  return display ? <span className="reader-equation">
    {formula}<CopyButton source={source} label={t("Copy LaTeX")}/>
  </span> : formula;
});
