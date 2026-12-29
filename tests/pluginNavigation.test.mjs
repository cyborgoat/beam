import assert from "node:assert/strict";
import test from "node:test";
import { imageFile, linkedImage, remapImage, sameImage, selectEditorTab, sidebarDrafts } from "../src/plugins/editorTabs.ts";
import { backStep, canMoveFolderTo, moveSelection } from "../src/plugins/navigation.ts";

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

test("unsaved sidebar rows follow their own tabs, folder and workspace until saved or discarded", () => {
  const tab = key => ({
    key, fallback: key === 1 ? "Untitled" : "Untitled " + key,
    mount: { revision: 1 }, target: { pluginId: "fixture" },
    meta: { workspace: "a", sidebarDraft: { sectionId: "tree", folder: "", untitledSuffix: ".txt" } },
  });
  const a = tab(1), b = tab(2), saved = tab(3), other = tab(4);
  saved.meta = { workspace: "a", documentId: "disk" };
  other.meta.workspace = "b";
  const pages = [a, b, saved, other];
  assert.deepEqual(sidebarDrafts(pages, saved).map(d => d.title), ["Untitled.txt", "Untitled 2.txt"]);
  Object.assign(b.meta.sidebarDraft, { folder: "Team\\Design", parentId: "subfolder", filename: "work.txt" });
  const row = sidebarDrafts(pages, b)[1];
  assert.equal(row.active, true);
  assert.equal(row.parentId, "subfolder");
  assert.equal(row.path, "Team/Design/work.txt");
  a.meta.sidebarDraft = { ...b.meta.sidebarDraft };
  assert.deepEqual(sidebarDrafts(pages, b).map(d => d.key), [1, 2]);
  b.meta = { workspace: "a", documentId: "new" };
  assert.deepEqual(sidebarDrafts(pages, b).map(d => d.key), [1]);
  assert.deepEqual(sidebarDrafts(pages.slice(1), b), []);
});

test("groups can move to root or another branch but never inside themselves", () => {
  assert.ok(canMoveFolderTo("A", "B"));
  assert.ok(canMoveFolderTo("B/A", ""));
  assert.ok(canMoveFolderTo("B/A", "B/AB"));
  assert.ok(!canMoveFolderTo("A", ""));
  assert.ok(!canMoveFolderTo("B/A", "B"));
  assert.ok(!canMoveFolderTo("B/A", "B/A"));
  assert.ok(!canMoveFolderTo("B", "B\\A\\C"));
});

test("image and document previews share a slot and preserve kept or edited tabs", () => {
  const image = imageFile("w", "Art", "Sketch #1.png");
  const picture = { preview: true, mount: { image }, meta: { dirty: false } };
  const doc = { preview: true, meta: { documentId: "note", dirty: false } };
  assert.deepEqual(selectEditorTab([doc], picture), [picture]);
  assert.deepEqual(selectEditorTab([picture], doc), [doc]);
  doc.meta.dirty = true;
  assert.deepEqual(selectEditorTab([doc], picture), [doc, picture]);
  picture.preview = false;
  assert.deepEqual(selectEditorTab([picture], doc), [picture, doc]);
  assert.ok(sameImage(image, linkedImage("w", "Notes", "../Art/Sketch%20%231.png")));
  const moved = remapImage(image, { workspace: "w", from: "Art", to: "Design/Art" });
  assert.equal(moved.folder, "Design/Art");
  assert.equal(remapImage(moved, { workspace: "w", from: "Design", to: null }).removed, true);
  assert.equal(remapImage(moved, { workspace: "w", from: "Des", to: null }), moved);
});
