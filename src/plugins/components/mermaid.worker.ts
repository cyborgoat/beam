import mermaid from "mermaid";
import { blockLimit } from "./markdown.ts";

// Accept diagram syntax only. The host controls layout limits, style, and
// interactions even for Markdown supplied by third-party plugins.
self.onmessage = async ({ data }: MessageEvent<{ source: string; dark: boolean }>) => {
  const { source, dark } = data;
  try {
    if (/^\s*---|%%\s*\{/.test(source)) throw Error();
    const text = dark ? "#f0f1f4" : "#202226";
    const surface = dark ? "#292a2e" : "#ffffff";
    const line = dark ? "#a4a6ae" : "#666872";
    const fill = dark ? "#373940" : "#f0f2f5";
    const accent = dark ? "#513629" : "#ffecdc";
    mermaid.initialize({
      startOnLoad: false, securityLevel: "stricter", theme: "base",
      limits: { maxSourceLength: blockLimit, maxEdges: 400, maxNodes: 250, maxDepth: 16, maxOutputLength: 2_000_000 },
      fontFamily: "system-ui, sans-serif",
      flowchart: { minNodeWidth: 44, padding: 9, rankSpacing: 32, nodeSpacing: 24 },
      themeVariables: {
        darkMode: dark, fontSize: "14px", background: surface, lineColor: line,
        primaryColor: fill, primaryTextColor: text, primaryBorderColor: line,
        secondaryColor: accent, secondaryTextColor: text, secondaryBorderColor: line,
        tertiaryColor: surface, tertiaryTextColor: text, textColor: text, edgeLabelBackground: surface,
        actorTextColor: text, actorBkg: fill, actorBorder: line, signalColor: line, signalTextColor: text,
        noteBkgColor: accent, noteTextColor: text, noteBorderColor: line,
      },
    });
    const { svg, width, height } = await mermaid.render("beam", source);
    if (!(width > 0 && height > 0) || !Number.isFinite(width + height)) throw Error();
    // Never attach diagram markup or interaction callbacks to the webview.
    // Soften only plain rectangular nodes. Leave special shapes and markers intact.
    const image = svg.includes("mermaid-flowchart") ? svg.replace(/<rect (?=[^>]*fill="var\(--_mb\)")(?![^>]*\brx=)/g, '<rect rx="6" ') : svg;
    self.postMessage({ url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(image), width, height });
  } catch {
    self.postMessage(null);
  }
};
