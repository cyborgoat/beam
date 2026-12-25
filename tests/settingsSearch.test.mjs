import assert from "node:assert/strict";
import test from "node:test";
import { searchSettings } from "../src/settingsSearch.ts";

for (const mac of [true, false]) {
  test(`Settings finds each hotkey and result type on ${mac ? "macOS" : "Windows"}`, () => {
    const all = searchSettings("", mac);
    assert.ok(Object.values(all.sections).every(Boolean));
    for (const { title, key } of all.launcherHotkeyItems) {
      const match = searchSettings(title, mac);
      assert.ok(match.sections.hotkeys, title);
      assert.ok(match.visibleLauncherHotkeys.some(item => item.key === key), title);
    }
    for (const { label, key } of all.indexing.visibleFilters) {
      const match = searchSettings(label, mac);
      assert.ok(match.sections.indexing, label);
      assert.ok(match.indexing.visibleFilters.some(item => item.key === key), label);
    }
  });
}

test("Settings preserves partial matches, shared terms and empty results", () => {
  const opacity = searchSettings("  GLASS  ", true);
  assert.ok(opacity.sections.appearance && opacity.showOpacity);
  assert.ok(searchSettings("reset hotkeys", false).showHotkeys);
  const shared = searchSettings("path", true);
  assert.ok(shared.sections.hotkeys && shared.sections.indexing);
  assert.ok(!Object.values(searchSettings("no such setting", true).sections).some(Boolean));
});

test("reset settings are searchable and browser cleanup leaves unrelated keys alone", async () => {
  for (const query of ["erase all data", "factory reset", "reset settings"]) {
    const match = searchSettings(query, true);
    assert.ok(match.sections.hotkeys && match.showReset);
  }
  const { resetStorage } = await import("../src/preferences/resetStorage.ts");
  const keys = ["beam.pluginHeight.fixture", "beam.searchSequence", "other", "mention:fixture:read", "beam.askWidth"];
  resetStorage({ length: keys.length, key: index => keys[index], removeItem: key => keys.splice(keys.indexOf(key), 1) });
  assert.deepEqual(keys, ["other"]);
});
