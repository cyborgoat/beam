import test from "node:test";
import assert from "node:assert/strict";
import { matchesPlugin } from "../src/plugins/discovery.ts";

const local = {
  id: "sample", name: "Sample", description: "Reader", keywords: ["document"], permissions: ["search:live"],
  alias_group: {alias:"read", subcommands:{open:["browse"]}},
  commands: [{name:"Volume", options:{alias:"vol"}}],
  fields: [{value:"private"}],
};
const entry = {...local, downloadUrl: "", commands: [
  {name:"Inspect", alias:"scan", subtitle:"Examine", shortcuts:["check"], keywords:["index"]},
]};

test("searches public command metadata and local aliases without indexing settings", () => {
  for (const query of ["", "Read browse", "doc VOL", "Sample Volume"]) {
    assert.ok(matchesPlugin(local, local, query));
  }
  assert.ok(matchesPlugin(entry, undefined, "INDEX inspect check scan"));
  assert.equal(matchesPlugin(local, local, "private"), false);
});

test("finds plugins with the Beam AI tag in both tabs", () => {
  assert.ok(matchesPlugin({...entry, tools: true}, undefined, "Beam AI"));
  assert.ok(matchesPlugin({...local, tools: true}, local, "Beam AI"));
  assert.equal(matchesPlugin(entry, undefined, "Beam AI"), false);
});
