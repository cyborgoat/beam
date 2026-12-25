import test from "node:test";
import assert from "node:assert/strict";
import { matchesPlugin, unfiltered } from "../src/plugins/discovery.ts";

const local = {
  id: "sample", name: "Sample", description: "Reader", keywords: ["document"], permissions: ["search:live"],
  enabled: false, live_access: false, alias_group: {alias:"read", subcommands:{open:["browse"]}},
  commands: [], dynamic_commands: [{name:"Volume", options:{alias:"vol"}}],
  fields: [{value:"private"}],
};
const entry = {...local, downloadUrl: "", commands: [
  {name:"Inspect", alias:"scan", subtitle:"Examine", shortcuts:["check"], keywords:["index"]},
]};

test("searches public command metadata and local aliases without indexing settings", () => {
  for (const query of ["Read browse", "doc VOL", "Sample Volume"]) {
    assert.ok(matchesPlugin(local, local, false, {...unfiltered, query}));
  }
  assert.ok(matchesPlugin(entry, undefined, false, {...unfiltered, query:"INDEX inspect check scan"}));
  assert.equal(matchesPlugin(local, local, false, {...unfiltered, query:"private"}), false);
});

test("status and permission filters distinguish requested and granted access", () => {
  const match = (status, permission = "search:live") => matchesPlugin(entry, local, true, {...unfiltered, status, permission});
  for (const status of ["Not installed", "Enabled", "Live access"]) assert.equal(match(status), false);
  for (const status of ["Updates", "Installed", "Disabled"]) assert.ok(match(status));
  assert.equal(match("Updates", "network"), false);
});
