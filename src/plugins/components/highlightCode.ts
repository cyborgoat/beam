import { common, createLowlight } from "lowlight";
import { createElement, type ReactNode } from "react";
import { blockLimit } from "./markdown.ts";

const highlighter = createLowlight(common);

// Mermaid has no bundled Lowlight grammar. Color common declarations, flow
// directions and connectors without running the diagram renderer on keystrokes.
highlighter.register("mermaid", hljs => ({
  keywords: {
    keyword: "graph flowchart sequenceDiagram classDiagram stateDiagram erDiagram journey gantt pie " +
      "mindmap timeline gitGraph quadrantChart requirementDiagram subgraph direction end title section " +
      "participant actor as activate deactivate loop alt else opt par and rect note over class classDef " +
      "style linkStyle state",
    literal: "LR RL TD TB BT",
  },
  contains: [
    hljs.COMMENT("%%", "$"), hljs.QUOTE_STRING_MODE, hljs.NUMBER_MODE,
    { scope: "symbol", match: /<?(?:--+|==+|-\.-|->)>*/ },
  ],
}));

// Only emit text and styled spans, even for code containing HTML.
function tokens(nodes: ReturnType<typeof highlighter.highlight>["children"]): ReactNode[] {
  return nodes.map((node, key) => {
    if (node.type === "text") return node.value;
    if (node.type !== "element") return null;
    const names = node.properties.className;
    const className = Array.isArray(names) ? names.join(" ") : String(names ?? "");
    return createElement("span", { key, className }, tokens(node.children));
  });
}

export function highlightCode(source: string, language?: string) {
  if (!language || source.length > blockLimit || !highlighter.registered(language)) return null;
  try {
    return tokens(highlighter.highlight(language, source).children);
  } catch {
    return null;
  }
}
