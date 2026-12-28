import assert from "node:assert/strict";
import test from "node:test";
import { selectEditorTab } from "../src/plugins/editorTabs.ts";
import { backStep, moveSelection } from "../src/plugins/navigation.ts";

test("Back skips the open AI sidebar and preserves unsaved work", () => {
  const state = { overlay:true, selected:true, side:true, query:"abc", dirty:true, canGoBack:true };
  for (const [key, step] of [["overlay","dismiss"],["selected","deselect"],["query","clear"],["dirty","confirm"]]) {
    assert.equal(backStep(state), step);
    delete state[key];
  }
  assert.equal(backStep(state), "pop");
  assert.equal(backStep({side:true, canGoBack:false}), "exit");
  assert.equal(backStep({}), "exit");
  assert.equal(backStep({ presentation: "inline" }), "exit");
});

test("only nested views pop inside editors and embedded settings", () => {
  for (const presentation of ["inline","settings","picker","tab"]) {
    assert.equal(backStep({presentation,canGoBack:true}), "pop");
    assert.equal(backStep({presentation,canGoBack:false}), presentation === "tab" ? "stay" : "exit");
    assert.equal(backStep({presentation,query:"abc"}), "clear");
  }
});

test("arrows wrap within a column even with an incomplete final grid row", () => {
  assert.equal(moveSelection(0,0,1), -1);
  assert.equal(moveSelection(0,4,-1), 3);
  assert.equal(moveSelection(2,8,-1,3), 5);
  assert.equal(moveSelection(5,8,1,3), 2);
  assert.equal(moveSelection(4,8,1,3), 7);
});

test("a single preview is replaced in place and switching to an open document retires it", () => {
  const file = documentId => ({ meta: { documentId, title: documentId, dirty: false } });
  const pinned = file("one");
  const first = { ...file("two"), preview: true };
  const next = { ...file("three"), preview: true };
  const tabs = selectEditorTab([pinned], first);
  assert.deepEqual(tabs, [pinned, first]);
  assert.equal(selectEditorTab(tabs, first), tabs);
  assert.deepEqual(selectEditorTab(tabs, next), [pinned, next]);
  assert.deepEqual(selectEditorTab(tabs, pinned), [pinned]);
  first.preview = false;
  assert.deepEqual(selectEditorTab(tabs, next), [pinned, first, next]);
});

test("switching files never replaces edits, failed workers, drafts or pending transfers", () => {
  const preview = { preview: true, meta: { documentId: "one", dirty: false } };
  const next = { preview: true, meta: { documentId: "two", dirty: false } };
  for (const keep of [
    { ...preview, meta: { ...preview.meta, dirty: true } },
    { ...preview, stopped: true },
    { ...preview, meta: { title: "Untitled" } },
    { ...preview, pending: 0 },
  ]) {
    assert.deepEqual(selectEditorTab([keep], next), [keep, next]);
  }
});
