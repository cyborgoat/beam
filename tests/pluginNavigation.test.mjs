import assert from "node:assert/strict";
import test from "node:test";
import { backStep, moveSelection } from "../src/plugins/navigation.ts";

test("Back peels off one layer and preserves unsaved work", () => {
  const state = { overlay:true, selected:true, side:true, query:"abc", dirty:true, canGoBack:true };
  for (const [key, step] of [["overlay","dismiss"],["selected","deselect"],["side","collapse"],["query","clear"],["dirty","confirm"]]) {
    assert.equal(backStep(state), step);
    delete state[key];
  }
  assert.equal(backStep(state), "pop");
  assert.equal(backStep({canGoBack:false}), "exit");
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
