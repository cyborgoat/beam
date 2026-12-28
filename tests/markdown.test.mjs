import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import { highlightCode } from "../src/plugins/components/highlightCode.ts";
import { blockKinds, blockLimit, citationLinks, mathDelimiters } from "../src/plugins/components/markdown.ts";

function html(source, count = 0) {
  return renderToStaticMarkup(createElement(Markdown, {
    skipHtml: true, remarkPlugins: [gfm, math, blockKinds, [citationLinks, count]],
  }, mathDelimiters(source)));
}

test("code colors preserve literal markup and whitespace for languages and aliases", () => {
  const source = '\tconst message = "<img src=x>";\n';
  for (const language of ["js", "TypeScript"]) {
    const out = renderToStaticMarkup(highlightCode(source, language));
    assert.match(out, /class="hljs-keyword">const<\/span>/);
    assert.match(out, /class="hljs-string"/);
    assert.equal(out.replace(/<\/?span[^>]*>/g, ""), '\tconst message = &quot;&lt;img src=x&gt;&quot;;\n');
  }
});

test("Mermaid source colors declarations, arrows and comments", () => {
  const out = renderToStaticMarkup(highlightCode("flowchart LR\nA --> B\n%% explanation", "mermaid"));
  assert.match(out, /class="hljs-keyword">flowchart</);
  assert.match(out, /class="hljs-symbol">--&gt;</);
  assert.match(out, /class="hljs-comment">%% explanation</);
});

test("unmarked, unknown and oversized blocks retain their plain text editor", () => {
  assert.equal(highlightCode("const a = 1"), null);
  assert.equal(highlightCode("const a = 1", "unknown-language"), null);
  assert.equal(highlightCode("x".repeat(blockLimit + 1), "js"), null);
});

test("inline and display formulas preserve currency, escaped dollars, and literal code samples", () => {
  const parsed = html("Prices $5, $12.50 and \\$20. $x^2$ or \\(y_1\\).\n\n$$a+b$$\n\n\\[\n\\sum_{n=0}^N n\n\\]");
  assert.match(parsed, /Prices \$5, \$12.50 and \$20/);
  assert.equal(parsed.match(/math-inline/g).length, 2);
  assert.equal(parsed.match(/math-display/g).length, 2);
  const code = "print('\\(x\\) $7 and $y$')";
  for (const input of ["`" + code + "`", "```py\n" + code + "\n```", "~~~\n" + code + "\n~~~"]) {
    assert.equal(mathDelimiters(input), input);
    assert.doesNotMatch(html(input), /math-(inline|display)/);
  }
});

test("unfinished blocks stay plain until their matching fence arrives", () => {
  for (const [fence, block] of [["$$", "x_1"], ["```", "mermaid\nflowchart TD\nA --> B"], ["~~~", "c#\nvar x = 4;"]]) {
    const open = fence + (fence === "$$" ? "\n" : "") + block;
    assert.match(html(open), /data-incomplete/);
    assert.doesNotMatch(html(open + "\n" + fence), /data-incomplete/);
  }
  assert.match(html("```c#\nclass Test {}\n```"), /language-c#/);
  assert.doesNotMatch(html("```\nclass Test {}\n```"), /language-/);
});

test("only real source numbers are linked, without rewriting links, code, or footnotes", () => {
  const source = "Report [1] and [3] with `[1]`, [1](https://example.org) and note[^a].\n\n[^a]: A note.";
  const out = html(source, 2);
  assert.equal(out.match(/#beam-source-1/g).length, 1);
  assert.match(out, /footnotes/);
  assert.doesNotMatch(out, /#beam-source-3/);
  assert.doesNotMatch(html(source), /#beam-source/);
});

test("diagram worker produces inert image data and falls back on invalid or configurable input", async t => {
  const original = globalThis.self;
  let output;
  globalThis.self = { postMessage: value => { output = value; } };
  t.after(() => { if (original) globalThis.self = original; else delete globalThis.self; });
  await import("../src/plugins/components/mermaid.worker.ts");
  for (const source of ["graph LR\nA-->B", "sequenceDiagram\nA->>B: Hello"]) {
    await self.onmessage({data:{source, dark:true}});
    assert.match(output.url, /^data:image\/svg\+xml/);
    assert.ok(output.width > 0 && output.height > 0);
  }
  for (const source of ["broken diagram", "%%{init: {}}%%\ngraph LR\nA-->B", "graph TD\n" + "x".repeat(33000)]) {
    await self.onmessage({data:{source, dark:false}});
    assert.equal(output, null);
  }
});
