import test from "node:test";
import { pickerPage } from "../src/ai/mentionPicker.ts";
import assert from "node:assert/strict";
import { changeText, insertMention, mentionQuery, readAttachments, readTextFiles, searchOptions, unavailable } from "../src/ai/chatDraft.ts";

const plugin = { title: "Board", pluginId: "board", plugin: "Board", aliases: [] };
const add = { ...plugin, title: "Add card", tool: "create_card", aliases: ["new ticket"] };

test("selecting at the caret keeps both mention targets through edits", () => {
  assert.equal(mentionQuery("a@b.com", 7), undefined);
  assert.deepEqual(searchOptions([plugin, add], "new tick"), [add]);
  const initial = { text: "Ask @bo then @add here" };
  const first = insertMention(initial, mentionQuery(initial.text, 7), plugin).draft;
  const end = first.text.indexOf("@add") + 4;
  const second = insertMention(first, mentionQuery(first.text, end), add).draft;
  assert.equal(second.text, "Ask @Board then @Add card here");
  const edited = changeText(second, "✓ " + second.text);
  assert.deepEqual(edited.mentions.map(m => edited.text.slice(m.start, m.end)), ["@Board", "@Add card"]);
  assert.equal(unavailable(edited.mentions, [plugin]).tool, add.tool);
  assert.equal(changeText(edited, edited.text.replace("Board", "Card")).mentions.length, 1);
});

test("attachment snapshots preserve UTF-8 and reject binary, unsupported and excessive input", async () => {
  const file = new File(["Café"], "notes.md");
  const [snapshot] = await readTextFiles([file], []);
  assert.deepEqual(snapshot, { name: "notes.md", sizeBytes: 5, text: "Café" });
  for (const bad of [new File(["text"], "file.pdf"), new File([new Uint8Array([255])], "bad.csv"),
    new File(["a\0b"], "bad.json"), new File(["a".repeat(262145)], "big.log")]) {
    await assert.rejects(readTextFiles([bad], []));
  }
  await assert.rejects(readTextFiles([file], Array(5).fill(snapshot)), /five/);
  await assert.rejects(readTextFiles([new File(["x".repeat(262144)], "file.rs")], [snapshot]), /256/);
});

test("pasted images and files share five slots with separate size limits", async () => {
  const screenshot = new File(["screenshot"], "clipboard", { type: "image/png" });
  const photo = new File(["photo"], "folder/PHOTO.JPEG");
  const picture = { width: 10, height: 20, dataUrl: "data:image/png;base64,AQ==", thumbnail: "data:image/png;base64,Ag==" };
  const prepared = [];
  const prepare = async file => { prepared.push(file); return picture; };
  const draft = await readAttachments([screenshot, new File(["abc"], "info.txt"), photo], {}, prepare);
  assert.deepEqual(prepared, [screenshot, photo]);
  assert.deepEqual(draft.images.map(f => f.name), ["clipboard", "PHOTO.JPEG"]);
  assert.equal(draft.textFiles[0].text, "abc");
  assert.deepEqual(changeText({ ...draft, text: "" }, "Describe").images, draft.images);
  await assert.rejects(readAttachments([photo, screenshot, photo], draft, prepare), /five/);
  await assert.rejects(readAttachments([photo, new File(["x".repeat(262144)], "a.py")], draft, prepare), /256/);
  await assert.rejects(readAttachments([{ type: "image/png", size: 16 * 1024 * 1024 + 1 }], draft, prepare), /16 MiB/);
  assert.equal(prepared.length, 2);
});

test("a title mention is bound to a saved identity and exact matches outrank active plugin hints", () => {
  const row = { ...plugin, item: { id: "a", title: "Example" } };
  const draft = insertMention({ text: "@cu" }, { start: 0, end: 3 }, row).draft;
  assert.equal(draft.text, "@Example ");
  assert.ok(unavailable(draft.mentions, [plugin, { ...row, item: { ...row.item, id: "b" } }]));
  assert.equal(unavailable(draft.mentions, [row]), undefined);
  const other = { ...add, title: "Add", pluginId: "second" };
  assert.deepEqual(searchOptions([add, other], "add", "board"), [other, add]);
});

test("reference picker pages the directory and resolves only a selected source", async () => {
  const sources = Array.from({length: 12}, (_, i) => ({ ...plugin, pluginId: "board" + i, title: "Board " + i }));
  const calls = [];
  const folder = { ...sources[3], title: "Work", item: { id: "group", kind: "folder", title: "Work" } };
  const session = {
    mentionCatalog: async () => [add],
    mentionPage: async (_, signal, source, request) => {
      calls.push([source, request.view, request.query, request.parentId]);
      return { hasItems: true, folders: true, rows: request.view === "folders" ? [folder] : [], actions: [add] };
    },
  };
  const browse = (input, level = {}, position = {}) => pickerPage(session, "", new AbortController().signal, sources, level, input, position);
  const first = await browse("");
  assert.equal(first.entries.length, 7);
  assert.equal((await browse("", {}, first.next)).entries.length, 5);
  assert.equal((await browse("Board 3")).entries[0].open.source, "board3");
  assert.equal((await browse("new ticket")).entries[0].option.tool, add.tool);
  assert.deepEqual(calls, []);
  const home = await browse("", { source: "board3" });
  assert.deepEqual(home.entries.map(row => row.open?.section), ["folders", "items", "actions", undefined]);
  const group = (await browse("", home.entries[0].open)).entries[0];
  assert.equal(group.open.folder.id, "group");
  const draft = insertMention({ text: "@W" }, {start: 0, end: 2}, group.option).draft;
  assert.equal(draft.text, "@📁 Work ");
  assert.ok(unavailable(draft.mentions, [{ ...folder, item: { id: "group", title: "Work" } }]));
  await browse("Board 3 Work/", {source: "board2"});
  await browse("board3 sprint");
  assert.deepEqual(calls.slice(-3), [
    ["board3", "folders", "Work", undefined], ["board3", "children", "", "group"], ["board3", "search", "sprint", undefined],
  ]);
});
