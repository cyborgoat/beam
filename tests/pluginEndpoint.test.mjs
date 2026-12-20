import assert from "node:assert/strict";
import test from "node:test";
import { endpointBase, resolveEndpoint } from "../src/plugins/endpoint.ts";

test("base and complete inputs resolve to the same exact POST target", () => {
  const suffix = "/service/query";
  for (const base of ["https://example.org/v1", "http://127.0.0.1:8080/proxy/v1", "http://[::1]:8080"]) {
    const full = base + suffix;
    assert.equal(endpointBase(full, suffix), base);
    for (const input of [base, base + "/", full, full + "/", " " + base + " "]) {
      assert.equal(resolveEndpoint(input, suffix), full);
    }
  }
});

test("endpoint inputs reject embedded credentials, queries and fragments", () => {
  for (const value of ["", "file:///tmp", "https://user:key@example.org", "https://example.org/?key=1",
    "https://example.org/#part", "https://example.org:0", "http://", "https:///v1", "https://example.org/a b"]) {
    assert.equal(resolveEndpoint(value, "/query"), undefined);
  }
});
