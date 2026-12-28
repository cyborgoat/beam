import type { Root, Nodes } from "mdast";

export const blockLimit = 32768;

// Normalize model-style delimiters before Markdown consumes backslash escapes.
// Never change a code sample, including a partial fence in a streaming reply.
export function mathDelimiters(body: string) {
  if (!/\\[()[\]]|\$\d/.test(body)) return body;
  let fence = "";
  let ticks = "";
  return body.split("\n").map(line => {
    const mark = /^(?: {0,3}> ?)*\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = "";
      return line;
    }
    if (mark && !ticks) {
      fence = mark[1];
      return line;
    }
    if (!line.trim()) ticks = "";
    if (/^(?: {4}|\t)/.test(line)) return line;
    return line.replace(/`+|\\[\\()[\]$`]|\${2,}|\$(?=\d[\d,.]*(?:$|\s+(?![+\-*/^=<>])))/g, token => {
      if (token.startsWith("`")) {
        if (!ticks) ticks = token;
        else if (ticks === token) ticks = "";
      }
      if (ticks) return token;
      if (token === "\\(" || token === "\\)") return "$";
      if (token === "\\[" || token === "\\]") return "$$";
      return token === "$" ? "\\$" : token;
    });
  }).join("\n");
}

// remark-math parses $$...$$ on one line as inline math. Preserve the
// author's display intent and leave incomplete blocks readable while typing.
export function blockKinds() {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    function visit(node: Nodes) {
      if (node.type === "inlineMath" || node.type === "math" || node.type === "code") {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined) return;
        if (node.type === "inlineMath") {
          if (source.startsWith("$$", start) && node.data?.hProperties)
            node.data.hProperties.className = ["language-math", "math-display"];
          return;
        }
        const fence = /^(`{3,}|~{3,}|\${2,})/.exec(source.slice(start, start + 256))?.[1];
        if (!fence) return;
        const last = source.lastIndexOf("\n", end - 1);
        const closer = source.slice(last + 1, end).replace(/^[>\s]+/, "").trimEnd();
        if (last < start || !closer.startsWith(fence) || closer.split(fence[0]).join("")) {
          node.data = { ...node.data, hProperties: { ...node.data?.hProperties, "data-incomplete": true } };
        }
        return;
      }
      if ("children" in node) node.children.forEach(visit);
    }
    visit(tree);
  };
}

// Give only a real result a citation. Markdown links and code are already
// distinct AST nodes, so a literal [1] inside a code sample stays literal.
export function citationLinks(count: number) {
  return (tree: Root) => {
    if (!count) return;
    function visit(node: Nodes) {
      if (!("children" in node) || node.type === "link" || node.type === "linkReference") return;
      const children: Nodes[] = node.children;
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child.type !== "text") { visit(child); continue; }
        const parts: Nodes[] = [];
        let start = 0;
        for (const match of child.value.matchAll(/\[([1-9]\d?)\]/g)) {
          if (Number(match[1]) > count) continue;
          if (match.index > start) parts.push({ type: "text", value: child.value.slice(start, match.index) });
          parts.push({ type: "link", url: "#beam-source-" + match[1], children: [{ type: "text", value: match[0] }] });
          start = match.index + match[0].length;
        }
        if (!start) continue;
        if (start < child.value.length) parts.push({ type: "text", value: child.value.slice(start) });
        children.splice(i, 1, ...parts);
      }
    }
    visit(tree);
  };
}
