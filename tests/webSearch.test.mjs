import test from "node:test";
import assert from "node:assert/strict";
import { SearchTurn, searchFailure } from "../src/ai/webSearch.ts";

test("search failures expose actionable status without forwarding raw errors", () => {
  const message = "Search rate limit reached. Try again later.";
  assert.deepEqual(searchFailure(message), { summary: message, error: message });
  for (const reason of ["internal: private query", new Error("private")]) {
    assert.doesNotMatch(JSON.stringify(searchFailure(reason)), /private/);
  }
});

const hits = Array.from({ length: 5 }, (_, i) => ({
  title: "Result " + i, url: "https://example.org/" + i, snippet: "Excerpt " + i,
}));

test("only top results from the same turn can be read, once each", async () => {
  const reads = [];
  const turn = new SearchTurn(async () => hits, async url => {
    reads.push(url);
    return { url, title: "Document", text: "a".repeat(64000) };
  });
  const read = source => turn.execute("read_search_result", { source });
  assert.ok((await read(1)).error);
  const result = await turn.execute("web_search", {query: "public question"});
  assert.deepEqual(result.sources[0], { label: "Result 0", url: hits[0].url });
  assert.equal(result.value[0].source, 1);
  assert.equal(result.value[3].readable, false);
  assert.ok((await read(4)).error);
  assert.ok((await read("https://example.org/0")).error);
  assert.ok((await turn.execute("read_search_result", {source: 1, url: "https://other.example"})).error);
  const page = await read(1);
  assert.equal(page.value.text.length, 16000);
  assert.ok(page.value.truncated);
  assert.ok((await read(1)).error);
  assert.deepEqual(reads, [hits[0].url]);
});

test("searches are bounded and citations stay stable across repeated hits", async () => {
  const requests = [];
  const turn = new SearchTurn(async query => {
    requests.push(query);
    return [hits[0], { ...hits[1], url: "https://example.org/" + query }];
  }, async url => ({ url, title: "Test", text: "OK" }));
  const search = query => turn.execute("web_search", {query});
  for (const invalid of ["", " ", "x".repeat(401), "beam_ref_2", "user-1/2/3"]) assert.ok((await search(invalid)).error);
  await search("first");
  assert.ok((await search(" FIRST ")).error);
  const next = await search("second");
  assert.deepEqual(next.value.map(row => row.source), [1, 3]);
  assert.equal(next.sources.length, 1);
  await search("last");
  assert.ok((await search("extra")).error);
  assert.deepEqual(requests, ["first","second","last"]);
  for (const source of [1,2,3]) assert.equal((await turn.execute("read_search_result", {source})).value.text, "OK");
  assert.ok((await turn.execute("read_search_result", {source:4})).error);
});
