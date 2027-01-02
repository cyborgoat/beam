import assert from "node:assert/strict";
import test from "node:test";
import { imageFile, linkedImage, remapImage, sameImage, selectEditorTab, sidebarDrafts } from "../src/plugins/editorTabs.ts";
import { backStep, canMoveFolderTo, discardAndExit, moveSelection, selectedRow } from "../src/plugins/navigation.ts";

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

test("discard only leaves the session and edit that were confirmed", async () => {
  let edited = false, exits = 0;
  const session = { discardRecovery: async () => () => { if (edited) throw Error("new edit"); } };
  const ref = { current: session };
  const leave = () => discardAndExit(ref, () => exits++);
  const replaced = leave();
  ref.current = null;
  await replaced;
  ref.current = session;
  const changed = leave();
  edited = true;
  await assert.rejects(changed, /new edit/);
  assert.equal(exits, 0);
  edited = false;
  await leave();
  assert.equal(exits, 1);
});

test("only nested views pop inside editors and embedded settings", () => {
  for (const presentation of ["inline","settings","picker","tab"]) {
    assert.equal(backStep({presentation,canGoBack:true}), "pop");
    assert.equal(backStep({presentation,canGoBack:false}), presentation === "tab" ? "stay" : "exit");
    assert.equal(backStep({presentation,query:"abc"}), "clear");
  }
});

test("selection follows the saved row across moves and stays nearby after deletion", () => {
  const rows = [{ id: "b" }, { id: "c" }, { id: "a" }];
  const saved = { id: "a", index: 1 };
  assert.equal(selectedRow(rows, undefined, "c"), 1);
  assert.equal(selectedRow(rows, saved, "c"), 2);
  assert.equal(selectedRow(rows, saved, undefined, { a: "b" }), 0);
  assert.equal(selectedRow(rows, saved, undefined, { a: null }), 1);
  assert.equal(selectedRow(rows.slice(0, 1), saved), 0);
  assert.equal(selectedRow([], saved), -1);
});

test("arrows wrap within a column even with an incomplete final grid row", () => {
  assert.equal(moveSelection(0,0,1), -1);
  assert.equal(moveSelection(0,4,-1), 3);
  assert.equal(moveSelection(2,8,-1,3), 5);
  assert.equal(moveSelection(5,8,1,3), 2);
  assert.equal(moveSelection(4,8,1,3), 7);
});

test("document and image previews share one slot and preserve edits, failures and transfers", () => {
  const pinned = { meta: { documentId: "one" } };
  const doc = { preview: true, meta: { documentId: "two" } };
  const picture = { preview: true, image: imageFile("w", "", "test.png"), meta: {} };
  for (const [first, next] of [[doc, picture], [picture, doc], [doc, { ...doc, meta: { documentId: "three" } }]]) {
    const tabs = selectEditorTab([pinned], first);
    assert.deepEqual(tabs, [pinned, first]);
    assert.equal(selectEditorTab(tabs, first), tabs);
    assert.deepEqual(selectEditorTab(tabs, next), [pinned, next]);
    assert.deepEqual(selectEditorTab(tabs, pinned), [pinned]);
    for (const state of [{ preview: false }, { stopped: true }, { pending: { token: 0 } }, { meta: { ...first.meta, dirty: true } }]) {
      const keep = { ...first, ...state };
      assert.deepEqual(selectEditorTab([keep], next), [keep, next]);
    }
  }
  const draft = { preview: true, meta: { title: "Untitled" } };
  assert.deepEqual(selectEditorTab([draft], doc), [draft, doc]);
});

test("unsaved sidebar rows follow their own tabs, folder and workspace until saved or discarded", () => {
  const tab = key => ({
    key, fallback: key === 1 ? "Untitled" : "Untitled " + key,
    revision: 1, target: { pluginId: "fixture" },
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

test("image tabs resolve relative links and follow folder moves and removals", () => {
  const image = imageFile("w", "Art", "Sketch #1.png");
  assert.ok(sameImage(image, linkedImage("w", "Notes", "../Art/Sketch%20%231.png")));
  const moved = remapImage(image, { workspace: "w", from: "Art", to: "Design/Art" });
  assert.equal(moved.folder, "Design/Art");
  assert.equal(remapImage(moved, { workspace: "w", from: "Design", to: null }).removed, true);
  assert.equal(remapImage(moved, { workspace: "w", from: "Des", to: null }), moved);
});
