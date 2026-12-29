import assert from "node:assert/strict";
import test from "node:test";
import { previewTransfer, transferEffects, transferRoutes } from "../src/ai/transfer.ts";

const provider = (id, direction, format="fixture") => ({ id, name:id, transfer:{format,direction,key:"items"} });
const signal = new AbortController().signal;

test("compatible providers page locally, redact private values and stage only selected changes", async () => {
  const endpoints = new Map([
    [provider("alpha","source"), request => {
      if (request.phase === "remove") {
        assert.deepEqual(request.rows,[{id:"2",values:{}}]);
        return { after:"remaining", affectedIds:["2"] };
      }
      const id = request.cursor ?? "1";
      return {rows:[{id,values:{name:id},privateValues:{detail:"private"}}],nextCursor:id === "1" ? "2" : undefined};
    }],
    [provider("beta","destination"), request => {
      if (request.phase === "preview") {
        assert.doesNotMatch(JSON.stringify(request),/private/);
        return {rows:request.rows,fields:["name","detail"].map(key => ({key,label:key,type:"text"}))};
      }
      assert.equal(request.rows.length,1);
      assert.equal(request.rows[0].values.detail,"private");
      return {after:"new",affectedIds:["new-id"]};
    }],
    [provider("other","destination","incompatible"),assert.fail],
  ]);
  const routes = transferRoutes(endpoints);
  assert.equal(routes.size,1);
  const pair = routes.get("alpha_to_beta");
  const { rows } = await previewTransfer(pair,"original",null,signal);
  assert.equal(rows.length,2);
  const copy = await transferEffects(pair,"original",null,[rows[1]],false);
  assert.equal(copy.remove.kind,"guard");
  const move = await transferEffects(pair,"original",null,[rows[1]],true);
  assert.equal(move.create.before,null);
  assert.equal(move.remove.before,"original");
  assert.equal(move.remove.changeType,"delete");
  pair.destination.transfer = () => ({after:"lost",affectedIds:[]});
  await assert.rejects(transferEffects(pair,"original",null,[rows[1]],true));
});

test("reject cycles before proposing changes", async () => {
  const pair = {source:{transfer:()=>({rows:[],nextCursor:"again"})},destination:{transfer:assert.fail}};
  await assert.rejects(previewTransfer(pair,"original",null,signal),/Invalid transfer/);
});
