import assert from "node:assert/strict";
import test from "node:test";
import { statusMessage, connectionMessage } from "./src/diagnostics.ts";

test("reachability is independent of authentication and model support", () => {
  for (const code of [200,204,400,401,403,405,422]) assert.match(statusMessage(code,true), /reachable/);
  for (const code of [301,302,307,308]) assert.match(statusMessage(code), /redirected.+Base URL/);
  assert.match(statusMessage(401), /API Key/);
  assert.match(statusMessage(404,true), /path/);
  assert.match(statusMessage(429), /rate limiting/);
  assert.match(statusMessage(502), /gateway/);
  for (const reason of ["DNS lookup failed","TLS verification failed","Connection refused","proxy","Request timed out","unexpected"])
    assert.doesNotMatch(connectionMessage(reason + " private server text"), /private/);
});
