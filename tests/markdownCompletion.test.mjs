import assert from "node:assert/strict";
import test from "node:test";
import { completion, relativeUrl, matchingFiles } from "../src/plugins/markdownCompletion.ts";

test("completion triggers keep labels and leave ordinary text and code alone", () => {
  assert.equal(completion("see ![[p", "]]").close, 2);
  assert.equal(completion("![map](city", ")").label, "map");
  assert.equal(completion("[doc](", "").media, false);
  assert.equal(completion("[[a", "").query, "a");
  assert.equal(completion("\n/tab", "").kind, "block");
  for (const text of ["a/b","[a](https://example", "`[[", "~~~\n/","\\[[a"]) assert.equal(completion(text, ""), undefined);
});

test("relative destinations and duplicate filenames stay within the selected folder", () => {
  assert.equal(relativeUrl("Work/Sub", "Work/蓝 (1).png"), "../%E8%93%9D%20%281%29.png");
  assert.equal(relativeUrl("Work", "Work/a#b.md"), "./a%23b.md");
  const files = ["Else/a.png","Here/a.png","Here/a.md"].map((path,i) =>
    ({path, name:path.split("/").pop(), modified: 10-i, image:path.endsWith(".png")}));
  assert.deepEqual(matchingFiles(files, "Here", "a", true).map(f=>f.path), ["Here/a.png","Else/a.png"]);
});
