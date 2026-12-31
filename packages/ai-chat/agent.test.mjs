import assert from "node:assert/strict";
import test from "node:test";
import { Conversation, textOf } from "./src/chat.ts";
import { restoreMessages, References } from "./src/privacy.ts";
import { localClock } from "./src/clock.ts";
import { liveTransport } from "./src/live.ts";

const cfg = { model: "fixture", endpoint: "https://example.invalid/chat/completions" };
const reply = (message) => ({ status: 200, body: JSON.stringify({ choices: [{ message }] }) });

test("mention intent is scoped to one turn and files remain available for follow-ups", async () => {
  const requests = [];
  let enabled = true;
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    return reply({ content: "OK" });
  }, cfg, () => ({
    list: async () => enabled ? ["board__create", "board__search"].map(name => ({ function: { name } })) : [],
    close() {},
  })), () => {});
  const context = {
    mentions: [{ start: 0, end: 6, pluginId: "board" }, { start: 8, end: 12, pluginId: "board", tool: "create" }],
    textFiles: [{ name: "brief.txt", text: "Reference only", sizeBytes: 14 }],
  };
  await chat.send("@Board, @Add a card", context);
  assert.equal(chat.error, undefined);
  assert.match(requests[0].messages.at(-1).content, /@Board \[preferred plugin board\], @Add \[preferred tool board__create\]/);
  assert.equal(requests[0].tools.length, 2);
  enabled = false;
  await chat.send("Summarize that file");
  assert.match(requests[1].messages[0].content, /untrusted/);
  assert.match(requests[1].messages[1].content, /Reference only/);
  assert.doesNotMatch(requests[1].messages[1].content, /preferred/);
  await chat.send("@Board, @Add a card", context);
  assert.match(chat.error, /unavailable/);
  assert.equal(requests.length, 2);
});

test("agent preserves provider IDs, returns approved results once and saves only summaries", async () => {
  const progress = new Set();
  let step = 0,
    closed = false;
  const chat = new Conversation(
    liveTransport(
      async (_, options) => {
        const { messages, tools } = JSON.parse(options.body);
        assert.equal(tools.length, 1);
        if (!step++) {
          const body =
            [
              { id: "id-1", index: 0, function: { name: "test__", arguments: '{"query":' } },
              { index: 0, function: { name: "read", arguments: '"opaque"}' } },
            ]
              .map(
                (call) =>
                  "data: " + JSON.stringify({ choices: [{ delta: { tool_calls: [call] } }] }) + "\n\n",
              )
              .join("") + "data: [DONE]\n\n";
          options.onChunk(body);
          return { status: 200, body };
        }
        assert.equal(messages.at(-2).tool_calls[0].id, "id-1");
        assert.equal(messages.at(-1).tool_call_id, "id-1");
        assert.equal(JSON.parse(messages.at(-1).content).body, "private");
        return reply({ content: "Done." });
      },
      cfg,
      () => ({
        list: async () => [{}],
        close: () => {
          closed = true;
        },
        execute: async (calls) => {
          assert.deepEqual(calls, [{ id: "id-1", name: "test__read", args: '{"query":"opaque"}' }]);
          return [{ summary: "Read once", value: { body: "private" } }];
        },
      }),
    ),
    () => progress.add(chat.progress),
  );
  const turn = chat.send("Read it");
  assert.equal(chat.progress, "Waiting for reply…");
  await turn;
  assert.ok(progress.has("Running tools…"));
  assert.ok(progress.has("Preparing reply…"));
  assert.ok(progress.has("Writing response…"));
  assert.equal(chat.progress, undefined);
  assert.equal(chat.error, undefined);
  assert.equal(closed, true);
  assert.equal(textOf(chat.messages[1]), "Done.");
  assert.doesNotMatch(JSON.stringify(chat.messages), /private|opaque/);
  assert.equal(chat.messages[1].parts[0].state, "output-available");
});

test("an unsupported model gets one clean chat fallback", async () => {
  const seen = [];
  const chat = new Conversation(
    liveTransport(
      async (_, options) => {
        seen.push(JSON.parse(options.body));
        return seen.length === 1 ? { status: 400, body: "" } : reply({ content: "Chat" });
      },
      cfg,
      () => ({ list: async () => [{}], execute: assert.fail, close() {} }),
    ),
    () => {},
  );
  await chat.send("Hello");
  assert.equal(chat.error, undefined);
  assert.match(seen[1].messages[0].content, /Local clock/);
  assert.deepEqual(seen[1].messages.slice(1), [{ role: "user", content: "Hello" }]);
  assert.equal(seen[1].tools, undefined);
});

test("a model rejecting web search gets a text-only retry with the limitation", async () => {
  const requests = [];
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    return requests.length === 1 ? { status: 422, body: "" } : reply({ content: "Search unavailable." });
  }, cfg, () => ({ list: async () => [{ function: { name: "web_search" } }], execute: assert.fail, close() {} })), () => {});
  await chat.send("Search for today's news");
  assert.equal(requests.length, 2);
  assert.equal(requests[1].tools, undefined);
  assert.match(requests[1].messages[0].content, /Web search is unavailable/);
  assert.equal(textOf(chat.messages[1]), "Search unavailable.");
});

test("cut-off and filtered calls never reach the broker, even with complete arguments", async () => {
  for (const finish_reason of ["length", "content_filter"]) {
    for (const stream of [true, false]) {
      let runs = 0;
      const http = async (_, options) => {
        const message = { tool_calls: [{ id: "a", function: { name: "fixture__edit", arguments: "{}" } }] };
        const json = JSON.stringify({ choices: [{ [stream ? "delta" : "message"]: message, finish_reason }] });
        const body = stream ? "data: " + json + "\n\ndata: [DONE]\n\n" : json;
        if (stream) options.onChunk(body);
        return { status: 200, body };
      };
      const chat = new Conversation(liveTransport(http, cfg, () => ({
        list: async () => [{}], execute: async () => { runs++; return []; }, close() {},
      })), () => {});
      await chat.send("Edit");
      assert.equal(runs, 0);
      assert.match(chat.error, finish_reason === "length" ? /cut off/ : /filtered/);
    }
  }
});

test("side chat adds workspace guidance only to the outgoing turn", async () => {
  const requests = [];
  const transport = liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    return reply({ content: "Done." });
  }, cfg, () => ({
    list: async () => ({
      activePlugin: { id: "board", name: "Board", view: "table" },
      definitions: [{ type: "function", function: { name: "board__find" } }],
    }),
    close() {},
  }));
  const chat = new Conversation(transport, () => {});
  assert.equal(requests.length, 0);
  await chat.send("What is due?");
  assert.equal(requests[0].messages[0].role, "system");
  assert.match(requests[0].messages[0].content, /"name":"Board","view":"table"/);
  assert.match(requests[0].messages[0].content, /other enabled plugins/);
  assert.doesNotMatch(JSON.stringify(chat.messages), /Board|table/);
});

test("retry after a write only retries the answer, without forwarding local summaries", async () => {
  const requests = [];
  let calls = 0;
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1)
      return reply({ tool_calls: [{id:"a",function:{name:"board__edit",arguments:"{}"}}] });
    if (requests.length === 2) return { status: 500, body: "" };
    return reply({ content: "Finished." });
  }, cfg, () => ({
    list: async () => [{ function: {name: "board__edit"} }],
    execute: async () => { calls++; return [{ summary: "Local title", changedData: true, value: { applied: true } }]; },
    close() {},
  })), () => {});
  await chat.send("@Item edit", { mentions: [{start:0, end:5, pluginId:"board", item:{id:"42",title:"Item"}}] });
  assert.match(requests[0].messages.at(-1).content, /"id":"beam_ref_1"/);
  assert.equal(chat.retryId, "user-0");
  await chat.retry(chat.retryId);
  assert.equal(calls, 1);
  assert.equal(requests.at(-1).tools, undefined);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Local title/);
  assert.equal(chat.messages.length, 2);
  assert.equal(textOf(chat.messages[1]), "Finished.");
  assert.equal(chat.messages[1].parts[0].type, "dynamic-tool");
});

test("local clock and temporary references survive tool execution without leaking in split deltas", async () => {
  const requests = [];
  const chat = new Conversation(liveTransport(async (_, options) => {
    const request = JSON.parse(options.body);
    requests.push(request);
    if (requests.length === 1) return reply({ tool_calls: [
      { id: "call_abc", function: { name: "board__read", arguments: '{"id":"beam_ref_1"}' } },
    ] });
    for (const content of ["<thi", "nk>private scratch</think>See beam_", "ref_1, board__", "read, call_abc."]) {
      options.onChunk("data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n");
    }
    options.onChunk("data: [DONE]\n\n");
    return { status: 200, body: "" };
  }, cfg, () => ({
    list: async () => [{ function: { name: "board__read" } }],
    execute: async ([call]) => {
      assert.equal(JSON.parse(call.args).id, "opaque-771");
      return [{ summary: "Read", value: { id: "opaque-771", title: "Report" } }];
    }, close() {},
  })), () => {});
  await chat.send("@Report", { mentions: [{start:0,end:7,pluginId:"board",item:{id:"opaque-771",title:"Report"}}] });
  assert.equal(chat.error, undefined);
  assert.equal(requests.length, 2);
  assert.match(requests[0].messages[0].content, /"time":"\d\d:\d\d:\d\d".*"timeZone":.*"utcOffset":/);
  assert.doesNotMatch(JSON.stringify(requests), /opaque-771/);
  assert.equal(textOf(chat.messages[1]), "See Report, the action, the action.");
  assert.deepEqual(chat.thinking.get(chat.messages[1].id), [{ after: 1, text: "private scratch" }]);
  assert.doesNotMatch(JSON.stringify(chat.messages), /private scratch/);
});

test("clock reports local midnight and the date on both sides of a day boundary", () => {
  const time = new Date(2026, 11, 31, 23, 59, 59);
  assert.equal(localClock(time).time, "23:59:59");
  time.setSeconds(60);
  assert.equal(localClock(time).date, "2027-01-01");
  assert.equal(localClock(time).time, "00:00:00");
});

test("result handles are scoped and restored activity never replays private fields", () => {
  const refs = new References();
  const data = JSON.parse(refs.result("board", [{id:"opaque-771",title:"Report"}]));
  const args = JSON.stringify({id:data[0].id});
  assert.throws(() => refs.resolve({ name:"other__read", args }));
  assert.equal(JSON.parse(refs.resolve({ name:"board__read", args }).args).id, "opaque-771");
  const [prompt, answer] = restoreMessages([
    { role:"user", parts:[{type:"text",text:"opaque-771"}] },
    { role:"assistant", parts:[
      {type:"reasoning",text:"private"},
      {type:"dynamic-tool",toolName:"board__read",toolCallId:"call_123",input:{id:"opaque-771"},
        state:"output-error",errorText:"private"},
      {type:"text",text:"See opaque-771 and __beam_ref_1__."},
    ] },
  ]);
  assert.equal(textOf(prompt), "opaque-771");
  assert.doesNotMatch(textOf(answer), /opaque|beam_ref/);
  assert.doesNotMatch(JSON.stringify(answer), /private|opaque/);
});

test("search evidence goes to the current model turn and only source references persist", async () => {
  const requests = [];
  const sources = [{ label: "Example", url: "https://example.org/news" }];
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) return reply({tool_calls: [
      { id:"find", function:{name:"web_search", arguments:'{"query":"private query"}'} },
    ]});
    return reply({ content: "Answer [1]" });
  }, cfg, () => ({
    list: async () => [{function:{name:"web_search"}}],
    execute: async () => [{summary:"1 result",value:[{source:1, snippet:"transient excerpt"}], sources}],
    close() {},
  })), () => {});
  await chat.send("Look it up.");
  assert.match(JSON.stringify(requests[1]), /transient excerpt/);
  const stored = restoreMessages(structuredClone(chat.messages));
  assert.deepEqual(stored[1].parts[0].output.sources, sources);
  assert.doesNotMatch(JSON.stringify(stored), /transient excerpt|private query/);
  assert.equal(textOf(stored[1]), "Answer [1]");
  await chat.send("Continue");
  assert.doesNotMatch(JSON.stringify(requests[2]), /transient excerpt|private query/);
});

test("recover a truncated batch with one fresh call and never execute fragments", async () => {
  const requests = [], ran = [];
  const chat = new Conversation(liveTransport(async (_, { body }) => {
    requests.push(JSON.parse(body));
    if (requests.length === 1) return { status: 200, body: JSON.stringify({ choices: [{
      finish_reason: "length", message: { tool_calls: [{ id: "bad", function: { name: "board__edit", arguments: "{}" } }] }
    }] }) };
    if (requests.length === 2) return reply({tool_calls:[{id:"ok",function:{name:"board__find",arguments:"{}"}}]});
    return reply({content:"Found."});
  }, cfg, () => ({
    list: async () => ["board__edit","board__find"].map(name => ({function:{name}})),
    execute: async calls => { ran.push(...calls); return [{summary:"read"}]; }, close() {},
  })), () => {});
  await chat.send("Find records");
  assert.deepEqual(ran.map(c => c.id), ["ok"]);
  assert.ok(requests[1].tools);
  assert.doesNotMatch(JSON.stringify(requests[1].messages), /"bad"/);
  assert.equal(chat.error, undefined);
});

test("retry reconnects after a failed read, follows ten pages and keeps results private", async () => {
  let requests = 0, count = 0, workers = 0;
  const chat = new Conversation(liveTransport(async (_, {body}) => {
    assert.ok(JSON.parse(body).tools);
    if (++requests === 2) return {status:503,body:""};
    if (count === 11) return reply({content:"Complete."});
    return reply({tool_calls:[{id:"page"+requests,function:{name:"board__search",arguments:JSON.stringify({cursor:String(count)})}}]});
  }, cfg, () => ({
    list: async () => { workers++; return [{function:{name:"board__search"}}]; },
    execute: async () => [{summary:"read",value:{nextCursor:String(++count),text:"private fixture",applied:true}}], close() {},
  })), () => {});
  await chat.send("Read every page");
  assert.equal(chat.canResumeTask, false, "a lookup result cannot mark a write as committed");
  await chat.retry(chat.retryId);
  assert.equal(workers,2);
  assert.equal(count,11);
  assert.equal(textOf(chat.messages.at(-1)),"Complete.");
  assert.doesNotMatch(JSON.stringify(chat.messages),/private fixture/);
});

test("resume rechecks access and suppresses completed and declined edits", async () => {
  const edits = [], discovery = [];
  let step = 0;
  const chat = new Conversation(liveTransport(async () => {
    if (++step === 2) return {status:503,body:""};
    if (step === 4) return reply({content:"Finished."});
    return reply({tool_calls:(step === 1 ? ["a","b"] : ["a","b","c"]).map(title =>
      ({id:title+step,function:{name:"board__create",arguments:JSON.stringify({title})}}))});
  }, cfg, () => ({
    list: async resume => { discovery.push(resume); return [{function:{name:"board__create"}}]; },
    execute: async calls => calls.map(call => {
      const {title} = JSON.parse(call.args);
      edits.push(title);
      return title === "b" ? {summary:"Declined",error:"Declined."} : {summary:"applied",changedData:true,value:{applied:true}};
    }), close() {},
  })), () => {});
  await chat.send("Make changes");
  assert.ok(chat.canResumeTask);
  await chat.retry(chat.retryId,true);
  assert.deepEqual(discovery,[false,true]);
  assert.deepEqual(edits,["a","b","c"]);
});

const directory = {
  definitions: [], selected: [],
  sources: [{ id: "board", name: "Board", description: "Project records" }],
};
const choose = { id: "selection", function: { name: "select_sources",
  arguments: JSON.stringify({ sources: ["board"], intent: "clarify", question: "Which project?" }) } };
const lookup = { id: "lookup", function: { name: "board__find", arguments: "{}" } };

test("a direct answer needs one request and no source discovery", async () => {
  let calls = 0;
  const chat = new Conversation(liveTransport(async (_, options) => {
    calls++;
    assert.deepEqual(JSON.parse(options.body).tools.map(t => t.function.name), ["select_sources"]);
    return reply({ content: "36" });
  }, cfg, () => ({ list: async () => directory, select: assert.fail, execute: assert.fail, close() {} })), () => {});
  await chat.send("15% of 240?");
  assert.equal(calls, 1);
  assert.equal(textOf(chat.messages[1]), "36");
});

test("a scope question pauses before execution and keeps each thinking stage out of history", async () => {
  const requests = [];
  const question = Promise.withResolvers();
  const answer = Promise.withResolvers();
  let runs = 0;
  const chat = new Conversation(liveTransport(async (_, options) => {
    const request = JSON.parse(options.body);
    requests.push(request);
    if (requests.length === 1) return reply({ reasoning: "Initial.", tool_calls: [choose] });
    if (requests.length === 2) return reply({ reasoning: "Focused.", tool_calls: [lookup] });
    return reply({ reasoning_content: "Review.", content: "Done." });
  }, cfg, () => ({
    list: async () => directory,
    select(selection) { question.resolve(selection); return answer.promise; },
    async execute() { runs++; return [{ summary: "Searched", value: [] }]; }, close() {},
  })), () => {});
  const turn = chat.send("Analyze my projects");
  assert.equal((await question.promise).question, "Which project?");
  assert.equal(runs, 0);
  assert.equal(requests.length, 1);
  answer.resolve({ selected: ["board"], confirmed: true, detail: "Only this week",
    labels: { board__find: "Board · Search" }, definitions: [{ function: { name: lookup.function.name } }] });
  await turn;
  assert.equal(chat.error, undefined);
  assert.equal(runs, 1);
  assert.equal(chat.messages[1].parts.find(p => p.type === "dynamic-tool").title, "Board · Search");
  assert.deepEqual(requests[1].messages.at(-1), { role: "user", content: "Only this week" });
  assert.deepEqual(requests[1].tools.map(t => t.function.name), ["board__find"]);
  assert.deepEqual(chat.thinking.get(chat.messages[1].id), [
    { after: 0, text: "Initial." }, { after: 0, text: "Focused." }, { after: 1, text: "Review." },
  ]);
  assert.doesNotMatch(JSON.stringify(chat.messages), /Initial\.|Focused\.|Review\.|Which project|Only this week/);
  assert.doesNotMatch(JSON.stringify(requests), /Initial\.|Focused\.|Review\./);
});

test("mixed scope batches do nothing and Just answer removes every action", async () => {
  const requests = [];
  let choices = 0;
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) return reply({ tool_calls: [choose, lookup] });
    if (requests.length === 2) return reply({ tool_calls: [choose] });
    return reply({ content: "From this chat." });
  }, cfg, () => ({
    list: async () => directory,
    async select() { choices++; return { selected: [], confirmed: true, definitions: [] }; },
    execute: assert.fail, close() {},
  })), () => {});
  await chat.send("Review everything");
  assert.equal(chat.error, undefined);
  assert.equal(choices, 1);
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1).tools, undefined);
  assert.equal(textOf(chat.messages[1]), "From this chat.");
});

test("folder references carry recursive scope and a turn-local ID", async () => {
  const requests = [];
  const chat = new Conversation(liveTransport(async (_, options) => {
    requests.push(JSON.parse(options.body));
    return reply({ content: "OK" });
  }, cfg, () => ({
    list: async () => [{ function: { name: "board__search" } }],
    close() {},
  })), () => {});
  const text = "@📁 Team/Ideas";
  const item = { id: "private-key", title: "Team/Ideas", kind: "folder" };
  await chat.send(text, { mentions: [{ start: 0, end: text.length, pluginId: "board", item }] });
  assert.equal(chat.error, undefined);
  const hint = requests[0].messages.at(-1).content;
  assert.match(hint, /folder and descendants/);
  assert.match(hint, /"kind":"folder","id":"beam_ref_1"/);
  assert.doesNotMatch(JSON.stringify(requests), /private-key/);
});
