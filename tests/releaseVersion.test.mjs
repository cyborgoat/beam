import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("desktop, generated SDK and website fallback share the release version", () => {
  const { version } = JSON.parse(read("package.json"));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, version, "Tauri");
  const cargo = read("src-tauri/Cargo.toml").split(/^\[/m).find(section => section.startsWith("package]"));
  assert.equal(cargo?.match(/^version = "([^"]+)"/m)?.[1], version, "Cargo.toml");
  const beam = read("src-tauri/Cargo.lock").split("[[package]]").find(pkg => /^name = "beam"$/m.test(pkg));
  assert.equal(beam?.match(/^version = "([^"]+)"/m)?.[1], version, "Cargo.lock");
  assert.equal(read("apps/website/lib/release.ts").match(/LATEST_VERSION_FALLBACK = "v([^"]+)"/)?.[1], version, "website");
});
