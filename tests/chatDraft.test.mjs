import test from "node:test";
import assert from "node:assert/strict";
import { changeText, insertMention, mentionQuery, readTextFiles, searchOptions, unavailable } from "../src/ai/chatDraft.ts";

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

test("a title mention is bound to a saved identity and exact matches outrank active plugin hints", () => {
  const row = { ...plugin, item: { id: "a", title: "Example" } };
  const draft = insertMention({ text: "@cu" }, { start: 0, end: 3 }, row).draft;
  assert.equal(draft.text, "@Example ");
  assert.ok(unavailable(draft.mentions, [plugin, { ...row, item: { ...row.item, id: "b" } }]));
  assert.equal(unavailable(draft.mentions, [row]), undefined);
  const other = { ...add, title: "Add", pluginId: "second" };
  assert.deepEqual(searchOptions([add, other], "add", "board"), [other, add]);
});
