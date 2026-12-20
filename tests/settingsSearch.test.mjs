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
