import assert from "node:assert/strict";
import test from "node:test";

test("Windows Delete works with keypad and missing codes while preserving search editing", async t => {
  t.mock.getter(navigator, "platform", () => "Win32");
  const { canRunActionShortcut, matchesShortcut, runBoundAction } = await import("../src/shortcuts.ts?delete");
  const empty = { value: "" };
  let requests = 0;
  const actions = [{ keybinding: "Delete", run: () => requests++ }];
  for (const code of ["Delete", "NumpadDecimal", "Unidentified", ""]) {
    const event = { key: "Delete", code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
      repeat: false, preventDefault() {}, stopPropagation() {} };
    assert.ok(canRunActionShortcut(event, empty));
    assert.ok(canRunActionShortcut(event, null));
    assert.equal(canRunActionShortcut(event, { value: "search" }), false);
    assert.ok(matchesShortcut(event, "Delete"));
    assert.equal(matchesShortcut({ ...event, ctrlKey: true }, "Delete"), false);
    assert.equal(matchesShortcut({ ...event, shiftKey: true }, "Delete"), false);
    assert.ok(runBoundAction(event, actions));
    assert.ok(runBoundAction({ ...event, repeat: true }, actions));
  }
  assert.equal(requests, 4);
  const decimal = { key: ".", code: "NumpadDecimal", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  assert.equal(canRunActionShortcut(decimal, empty), false);
  assert.equal(matchesShortcut(decimal, "Delete"), false);
  assert.equal(canRunActionShortcut({ ...decimal, code: "Delete", key: "Unidentified" }, { value: "text" }), false);
});

for (const platform of ["MacIntel", "Win32"]) {
  test(`standard plugin keys and text editing on ${platform}`, async t => {
    const mac = platform === "MacIntel";
    t.mock.getter(navigator, "platform", () => platform);
    const { shortcuts } = await import(`../packages/plugin-sdk/src/shortcuts.ts?${platform}`);
    const { canRunActionShortcut, formatShortcutParts, isEmptyBackspace, matchesShortcut, previewShortcut } =
      await import(`../src/shortcuts.ts?${platform}`);
    const key = (code, mod = false) => ({
      code, key: code.replace(/^Key/, ""), repeat: false,
      metaKey: mod && mac, ctrlKey: mod && !mac, shiftKey: false, altKey: false,
    });
    const empty = { value: "", selectionStart: 0, selectionEnd: 0 };
    const filter = { ...empty, value: "text" };
    assert.deepEqual(formatShortcutParts(previewShortcut), [mac ? "⇧" : "Shift", "Space"]);
    assert.ok(matchesShortcut({ ...key("Space"), shiftKey: true }, previewShortcut));
    assert.equal(matchesShortcut(key("Space"), previewShortcut), false);
    const remove = mac ? key("Backspace", true) : key("Delete");
    assert.deepEqual(formatShortcutParts(shortcuts.delete), mac ? ["⌘", "⌫"] : ["Delete"]);
    assert.ok(matchesShortcut(remove, shortcuts.delete));
    assert.ok(canRunActionShortcut(remove, empty));
    assert.ok(canRunActionShortcut(remove, null));
    assert.equal(canRunActionShortcut(remove, filter), false);
    assert.equal(matchesShortcut({ ...remove, shiftKey: true }, shortcuts.delete), false);
    assert.equal(matchesShortcut(key("Backspace"), shortcuts.delete), false);
    assert.equal(isEmptyBackspace(remove, ""), false);
    assert.ok(isEmptyBackspace(key("Backspace"), ""));
    assert.equal(canRunActionShortcut(key("KeyD"), empty), false);
    assert.equal(canRunActionShortcut(key("F2"), empty), !mac);
    assert.equal(matchesShortcut(key("F2"), shortcuts.rename), !mac);
    for (const [action, letter] of Object.entries({
      new: "N", edit: "E", save: "S", copy: "C", open: "O", refresh: "R", duplicate: "D", search: "F",
    })) {
      assert.ok(matchesShortcut(key("Key" + letter, true), shortcuts[action]));
      assert.deepEqual(formatShortcutParts(shortcuts[action]), [mac ? "⌘" : "Ctrl", letter]);
    }
    assert.ok(matchesShortcut(key("NumpadEnter", true), shortcuts.submit));
    assert.ok(matchesShortcut({ ...key("KeyF", true), shiftKey: true }, shortcuts.filter));
    assert.equal(canRunActionShortcut(key("KeyV", true), empty), false);
    assert.equal(canRunActionShortcut(key("KeyC", true), { ...filter, selectionEnd: 2 }), false);
    globalThis.window = { getSelection: () => "" };
    t.after(() => { delete globalThis.window; });
    assert.ok(canRunActionShortcut(key("KeyC", true), empty));
    window.getSelection = () => "selected text";
    assert.equal(canRunActionShortcut(key("KeyC", true), null), false);
  });
}
