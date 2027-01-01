import { transferRoutes, transferDefinition, previewTransfer, transferEffects, type Route } from "./transfer";
import { reviewTransfer } from "./TransferReview";
import type { TransferHandler, MentionPageRequest } from "@beam/plugin-sdk";
import { t } from "../i18n.ts";
import { clockTool, localClock } from "../../packages/ai-chat/src/clock";
import { readPages } from "./pages";
import { commands } from "../bindings";
import { SearchTurn, searchFailure, searchTools, type SearchHit } from "./webSearch";
import { agentRequest, type Provider, type Status } from "./access";
import { toolReview, validToolReview, type ToolReview } from "@beam/plugin-sdk";
import { publishChange, type DataChange } from "./dataChanges";
import type { ReviewEntry } from "./ReviewCard";
import { ask as review } from "./Review";
import { connection, toolCallKey, type Overlay, type Spec } from "./mcp";
import { scopeSuggestionLimit, validSelection, webSource, type Catalog, type Selection, type Source } from "../../packages/ai-chat/src/scope";
import type { Call, Result } from "../../packages/ai-chat/src/agent";

type Server = Awaited<ReturnType<typeof connection>>;
function toolTitle(spec: Spec) {
  return typeof spec.title === "string" ? spec.title.replace(/\s+/g, " ").trim().slice(0, 64) : "";
}

type Tool = { provider: Provider; server: Server; spec: Spec };
type Staged = {
  i: number;
  label: string;
  detail: string;
  review?: ToolReview;
  effect: Record<string, unknown>;
  provider: Provider;
  danger: boolean;
  argument?: string;
};
// Only presentation data reaches the dialog. Tickets and effects stay in the broker.
function reviewEntry({ label, detail, review, provider, effect, danger }: Staged): ReviewEntry {
  const changeType = danger || effect.changeType === "delete" ? "delete" :
    effect.changeType === "create" || effect.kind === "create_document" || effect.kind === "create_folder" ? "create" : "update";
  return { label, detail, review, providerName: provider.name, changeType };
}

// Only group deletions of individual records through the same tool. Folder
// operations and removals with broader effects keep their own prompts.
function deletionId(effect: Staged["effect"]) {
  const ids = effect.affectedIds;
  return effect.kind === "storage" && effect.changeType === "delete" && typeof effect.after === "string" &&
    Array.isArray(ids) && ids.length === 1 && typeof ids[0] === "string" ? ids[0] : undefined;
}

const failed = (summary: string): Result => ({ error: summary, summary });
const deny = "Declined. Do not retry.";
const inactive = "Access changed. Start another turn.";
const limit = 64000;

function command(provider: Provider, id: string, arg?: string) {
  const command = provider.commands.find((c) => c.id === id);
  if (!command) return;
  return {
    id: provider.id,
    command: id,
    title: command.title,
    plugin: provider.name,
    icon: provider.icon,
    revision: provider.revision,
    argument: command.argument ? arg?.slice(0, 256) : undefined,
  };
}

export type SideContext = { pluginId: string; view: string; excluded: ReadonlySet<string> };

function scopedProviders(providers: Provider[], side?: SideContext) {
  return providers.filter(p => p.selected && (!side || (p.tools && !side.excluded.has(p.id))));
}

function addTools(tools: Map<string, Tool>, provider: Provider, server: Server) {
  for (const spec of server.tools) {
    const name = provider.id + "__" + spec.name;
    if (
      tools.size >= 100 || tools.has(name) ||
      !/^[a-z0-9_-]{1,64}$/.test(name) ||
      typeof spec.description !== "string" ||
      !spec.inputSchema?.properties ||
      !["search", "private", "write", "destructive"].includes(spec._meta?.["beam.x21labs.com/access"])
    )
      continue;
    tools.set(name, { provider, server, spec });
  }
}

async function discoverTools(
  tools: Map<string, Tool>, providers: Provider[], signal: AbortSignal, profile: string, endpoints?: Map<Provider, TransferHandler>,
) {
  for (const provider of providers.filter((p) => p.tools)) {
    signal.throwIfAborted();
    try {
      const server = await connection(provider, { signal, profile });
      if (server.transfer) endpoints?.set(provider, server.transfer);
      addTools(tools, provider, server);
    } catch {
      /* One invalid extension must not break other integrations. */
    }
  }
}

export type MentionOption = {
  pluginId: string; plugin: string; tool?: string;
  item?: import("@beam/plugin-sdk").AiItem;
  title: string; description: string; aliases: string[];
};

function sourceOption(provider: Provider): MentionOption {
  return { pluginId: provider.id, plugin: provider.name, title: provider.name, description: t("Any enabled action"), aliases: [] };
}

function actionOptions(tools: Map<string, Tool>): MentionOption[] {
  return [...tools.values()].map(({ provider, spec }) => {
    const fallback = spec.name.replace(/[_-]+/g, " ").replace(/^./, c => c.toUpperCase());
    const aliases = spec._meta["beam.x21labs.com/aliases"];
    return {
      ...sourceOption(provider), tool: spec.name, title: toolTitle(spec) || fallback, description: spec.description,
      aliases: Array.isArray(aliases) ? aliases.filter(a => typeof a === "string") : [],
    };
  });
}

// The directory needs no workers. Only an action search or verification requests definitions.
export async function mentionCatalog(signal: AbortSignal, side?: SideContext, actions?: string[]) {
  const status = await agentRequest("status");
  signal.throwIfAborted();
  if (!status.enabled) return [];
  const providers = scopedProviders(status.providers, side).filter(p => p.tools)
    .sort((a, b) => Number(b.id === side?.pluginId) - Number(a.id === side?.pluginId));
  if (!actions) return providers.map(sourceOption);
  const options: MentionOption[] = [];
  for (const provider of providers.filter(p => actions.includes(p.id))) {
    // Close each metadata worker before loading the next. The per-turn tool
    // budget should never hide the last plugin in directory search.
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const tools = new Map<string, Tool>();
      await discoverTools(tools, [provider], controller.signal, status.profile);
      signal.throwIfAborted();
      options.push(...actionOptions(tools));
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
    }
  }
  return options;
}

// Only the explicitly chosen integration receives a local lookup. It cannot stage writes.
export async function mentionPage(signal: AbortSignal, side: SideContext | undefined, pluginId: string,
  request: MentionPageRequest | { ids: string[] }) {
  const status = await agentRequest("status");
  const provider = scopedProviders(status.providers, side).find(p => p.id === pluginId && p.tools);
  if (!status.enabled || !provider) return { rows: [], actions: [], folders: false, hasItems: false };
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const server = await connection(provider, { signal: controller.signal, profile: status.profile });
    const tools = new Map<string, Tool>();
    addTools(tools, provider, server);
    const { items, nextCursor } = await server.items(request);
    await agentRequest("check", null, provider, status.profile);
    signal.throwIfAborted();
    const rows: MentionOption[] = items.map(({ id, title, detail, kind }) => ({
      pluginId, plugin: provider.name, title, item: { id, title, ...(kind && { kind }) },
      description: detail || provider.name, aliases: detail ? [detail] : [],
    }));
    return { rows, nextCursor, actions: actionOptions(tools), folders: server.folders, hasItems: server.hasItems };
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

export type Inverse = { provider: Provider; peer?: string; token: string; profile: string; label: string };
type ScopeChoice = { sources: string[]; detail: string };
export type ScopeQuestion = {
  text: string;
  options: Source[];
  more: Source[];
  draft: ScopeChoice;
  answer(choice: ScopeChoice): void;
};
export type ToolRun = { label?: string; count: number; startedAt: number; pausedAt?: number; question?: ScopeQuestion };

export class Broker {
  private readonly controller = new AbortController();

  private readonly batches = new Map<string, Inverse[]>();

  undoBatch(chatId: string) { return this.batches.get(chatId); }

  restoreUndo(chatId: string, batch: Inverse[]) {
    this.forget(chatId);
    this.batches.set(chatId, batch);
  }

  forget(chatId: string) {
    const batch = this.batches.get(chatId);
    this.batches.delete(chatId);
    for (const { token, provider, profile } of batch ?? [])
      void agentRequest("cancel", token, provider, profile).catch(() => {});
  }

  undoAction(chatId: string, excluded?: ReadonlySet<string>) {
    const batch = this.batches.get(chatId);
    if (!batch?.length || batch.some(i => excluded?.has(i.provider.id) || (i.peer && excluded?.has(i.peer)))) return;
    const label = batch.length === 1 ? t("Undo change") : t("Undo {0} changes", batch.length);
    return { label, run: async () => {
      const signal = this.controller.signal;
      const approved = await review({
        title: label + "?", description: t("Restore previous values and remove newly created items. Changed items will be skipped."),
        text: batch.map(item => item.label).join("\n"), danger: true, confirm: t("Undo"),
      }, signal);
      if (!approved.length || signal.aborted || this.batches.get(chatId) !== batch) return;
      this.batches.delete(chatId);
      let done = 0;
      // Storage snapshots can depend on earlier writes in this batch.
      for (const { token, provider, profile } of [...batch].reverse()) {
        if (signal.aborted) break;
        try {
          const changes = await agentRequest<DataChange | DataChange[]>("undo", token, provider, profile);
          if (Array.isArray(changes)) changes.forEach(publishChange);
          else publishChange(changes);
          done++;
        } catch { /* Continue independent changes on conflict. */ }
      }
      return done === batch.length ? t("Changes undone") : t("Undid {0} of {1} · Data or access changed", done, batch.length);
    } };
  }

  retain(open?: Set<string>) {
    for (const id of this.batches.keys()) if (!open?.has(id)) this.forget(id);
  }

  dispose() {
    this.retain();
    this.controller.abort();
  }

  attach(port: MessagePort, side?: SideContext, report?: (run?: ToolRun) => void, chatId = "",
    searchAllowed: () => boolean = () => false) {
    const controller = new AbortController();
    const signal = controller.signal;
    const tools = new Map<string, Tool>();
    let routes = new Map<string, Route>();
    let status: Status;
    let search: SearchTurn | undefined;
    let searchUsed = false;
    const checkSearch = async () => {
      const now = await agentRequest("status");
      signal.throwIfAborted();
      if (!now.enabled || !searchAllowed() || now.profile !== status.profile ||
          !now.search || now.search.revision !== status.search?.revision) throw Error(inactive);
    };
    let count = 0,
      round = 0;
    let busy = false;
    const duplicates = new Set<string>();
    let run: ToolRun | undefined;
    function update(next?: ToolRun) {
      if (run === next) return;
      run = next;
      report?.(next);
    }
    // Time each batch independently. Queued dialogs and time spent deciding
    // are excluded, even when multiple destructive actions need approval.
    async function ask(...args: Parameters<typeof review>) {
      const pausedAt = performance.now();
      if (run) update({ ...run, pausedAt });
      try {
        return await review(...args);
      } finally {
        if (run) update({ label: run.label, count: run.count, startedAt: run.startedAt + (performance.now() - pausedAt) });
      }
    }
    const close = () => {
      if (signal.aborted) return;
      update();
      controller.abort();
      this.controller.signal.removeEventListener("abort", close);
      port.onmessage = port.onmessageerror = null;
      port.close();
    };
    port.onmessageerror = close;
    if (this.controller.signal.aborted) return close();
    this.controller.signal.addEventListener("abort", close, { once: true });
    let reconciling = false;
    const refreshed = new Set<Provider>();
    let sources: Source[] = [];
    let mentioned: string[] = [];
    let selected = new Set<string>();
    let confirmed = false;
    const endpoints = new Map<Provider, TransferHandler>();
    const loaded = new Set<Provider>();
    let offered = new Set<string>();

    async function checkAccess() {
      const now = await agentRequest("status");
      signal.throwIfAborted();
      if (!now.enabled || now.profile !== status.profile ||
          ((searchUsed || selected.has(webSource)) && (!searchAllowed() || now.search?.revision !== status.search?.revision)) ||
          status.providers.some(p => !now.providers.some(current =>
            current.id === p.id && current.revision === p.revision && current.source === p.source && current.selected)))
        throw Error(inactive);
    }

    async function discover(resume: boolean, mentions: string[]) {
      if (status) throw Error(inactive);
      reconciling = resume;
      status = await agentRequest("status");
      if (!status.enabled) return [];
      status.providers = scopedProviders(status.providers, side);
      sources = status.providers.map(p => ({
        id: p.id, name: p.name, description: p.description?.slice(0, 180) ?? "", ...(!p.tools && { manual: true }),
      }));
      if (searchAllowed() && status.search) sources.push({ id: webSource, name: t("Web Search"), description: "Search the public web" });
      selected = new Set(mentions.filter(id => status.providers.some(p => p.id === id)));
      mentioned = [...selected];
      return catalog();
    }

    async function select(selection: Selection) {
      if (!status?.enabled || confirmed || !validSelection(selection, sources)) throw Error(inactive);
      const proposed = new Set([...selected, ...selection.sources]);
      // A focused lookup can grow into an unplanned sweep, even across batches.
      const askUser = selection.intent === "clarify" ||
        (selection.intent !== "explicit" && proposed.size > 1 && proposed.size > selected.size);
      let detail: string | undefined;
      if (askUser) {
        if (!report) throw Error(inactive);
        confirmed = true;
        // Keep explicit mentions visible even when they exceed the suggestion limit.
        const ranked = [...new Set([...mentioned, ...selection.sources, ...selected])];
        const shortlist = ranked.slice(0, Math.max(scopeSuggestionLimit, mentioned.length));
        const byId = new Map(sources.map(source => [source.id, source]));
        const startedAt = performance.now();
        const choice = await new Promise<ScopeChoice>((resolve, reject) => {
          const abort = () => reject(Error(inactive));
          signal.throwIfAborted();
          signal.addEventListener("abort", abort, { once: true });
          update({ count: 0, startedAt, pausedAt: startedAt, question: {
            text: selection.question?.trim() || t("Which sources should I check?"),
            options: shortlist.map(id => byId.get(id)!),
            more: sources.filter(source => !shortlist.includes(source.id)),
            draft: { sources: shortlist, detail: "" },
            answer(choice) {
              signal.removeEventListener("abort", abort);
              resolve(choice);
            },
          } });
        });
        update();
        selected = new Set(choice.sources.filter(id => sources.some(source => source.id === id)));
        detail = choice.detail.trim().slice(0, 1000);
      } else selected = proposed;
      await checkAccess();
      return catalog(detail);
    }

    async function catalog(detail?: string): Promise<Catalog> {
      const current = side && status.providers.find(p => p.id === side.pluginId);
      const providers = status.providers.filter(p => selected.has(p.id));
      const definitions: { type: string; function: { name: string; description: string; parameters: unknown } }[] = [clockTool];
      const labels: Record<string, string> = {};
      if (selected.has(webSource) && status.search) {
        const { revision } = status.search;
        search ??= new SearchTurn(async query => {
          const requestId = crypto.randomUUID();
          const stop = () => void commands.cancelPage(requestId).catch(() => {});
          signal.addEventListener("abort", stop, { once: true });
          try {
            return await agentRequest<SearchHit[]>("search.run", { query, requestId, revision }, undefined, status.profile);
          } finally { signal.removeEventListener("abort", stop); }
        }, async url => (await readPages([url], "chats:" + status.profile, signal))[0]);
        definitions.push(...searchTools);
      }
      const fresh = providers.filter(p => !loaded.has(p));
      await discoverTools(tools, fresh, signal, status.profile, endpoints);
      for (const p of fresh) loaded.add(p);
      routes = transferRoutes(new Map([...endpoints].filter(([p]) => selected.has(p.id))));
      if (routes.size) definitions.push(transferDefinition(routes));
      for (const [name, { spec, provider }] of tools) {
        if (!selected.has(provider.id)) continue;
        const title = toolTitle(spec);
        if (title) labels[name] = provider.name + " · " + title;
        definitions.push({
          type: "function",
          function: { name, description: spec.description, parameters: spec.inputSchema },
        });
      }
      const fallback = providers.filter(p => p !== current).flatMap((p) =>
        p.commands.map(
          (c) =>
            p.id +
            "/" +
            c.id +
            " (" +
            c.title +
            (c.argument ? ", accepts prefill" : "") +
            (p.tools ? ", explicit open only" : "") +
            ")",
        ),
      );
      if (fallback.length)
        definitions.push({
          type: "function",
          function: {
            name: "suggest_open",
            description:
              "Offer a manual handoff only for an explicit request to open a plugin or a step requiring the user's interaction. Never use to answer a question, calculate, convert, or look up accessible data. Commands: " +
              fallback.join(", "),
            parameters: {
              type: "object",
              properties: {
                command: { type: "string" },
                argument: { type: "string" },
                reason: { type: "string", enum: ["explicit_open", "manual_step"] },
              },
              required: ["command", "reason"],
              additionalProperties: false,
            },
          },
        });
      const available = confirmed && !selected.size ? [] : definitions.slice(0, 100);
      offered = new Set(available.map(d => d.function.name));
      return {
        definitions: available, labels, sources, selected: [...selected], confirmed, detail,
        ...(current && side && { activePlugin: { id: current.id, name: current.name, view: side.view } }),
      };
    }
    const transfer = async (call: Call): Promise<Result> => {
      const tickets = new Map<string, Provider>();
      const profile = status.profile;
      try {
        const { route, mode = "move" } = JSON.parse(call.args);
        const pair = routes.get(route);
        if (!pair || !["copy", "move"].includes(mode)) return failed("Choose an available transfer route and mode.");
        const source = pair.source.provider, destination = pair.destination.provider;
        const check = (p: Provider) => agentRequest("check", null, p, profile);
        const snapshot = async (p: Provider) => {
          await check(p);
          signal.throwIfAborted();
          return commands.pluginStorageGet(p.id, p.revision, p.transfer!.key);
        };
        update({ count: 1, startedAt: performance.now(), label: t("Checking saved records…") });
        const [from, to] = await Promise.all([snapshot(source), snapshot(destination)]);
        const plan = await previewTransfer(pair, from, to, signal);
        await Promise.all([check(source), check(destination)]);
        const total = plan.skipped + plan.rows.length;
        if (!plan.rows.length) return { summary: "No matching records", value: { matched: 0, skipped: total } };
        update({ count: plan.rows.length, startedAt: performance.now(), pausedAt: performance.now(), label: t("Review transfer") });
        const choice = await reviewTransfer({ ...plan, move: mode === "move", source: source.name, destination: destination.name }, signal);
        if (!choice) return failed(deny);
        const { rows, move } = choice;
        update({ count: rows.length, startedAt: performance.now(), label: t("Applying selection…") });
        await Promise.all([check(source), check(destination)]);
        signal.throwIfAborted();
        const effects = await transferEffects(pair, from, to, rows, move);
        const stage = async (p: Provider, effect: object) => {
          signal.throwIfAborted();
          const token = await agentRequest<string>("stage", effect, p, profile);
          tickets.set(token, p);
          return token;
        };
        const tokens = { destination: await stage(destination, effects.create), source: await stage(source, effects.remove) };
        signal.throwIfAborted();
        const { token, change } = await agentRequest<{token: string; change: DataChange[]}>(
          "commitLinked", tokens, destination, profile);
        tickets.clear();
        change.forEach(publishChange);
        this.forget(chatId);
        const label = (move ? t("Move") : t("Copy")) + " · " + rows.length + " · " + source.name + " → " + destination.name;
        if (this.controller.signal.aborted) void agentRequest("cancel", token, destination, profile).catch(() => {});
        else this.batches.set(chatId, [{ token, provider: destination, peer: move ? source.id : undefined, label, profile }]);
        return { summary: label, changedData: true, value: { applied: true, operation: move ? "move" : "copy", count: rows.length, skipped: total - rows.length } };
      } catch {
        return failed("Transfer could not finish. Recheck saved records, permissions and edited fields before reviewing again.");
      } finally {
        await Promise.allSettled([...tickets].map(([ticket, p]) => agentRequest("cancel", ticket, p, profile)));
      }
    };
    const batch = async (calls: Call[]) => {
      if (!status?.enabled || ++round > 32 || calls.length > 8 || (count += calls.length) > 128) throw Error("Tool limit reached.");
      // Reject the entire batch before prefetch, including previously loaded sources.
      if (calls.some(c => !offered.has(c.name))) return calls.map(() => failed("Action outside the current scope."));
      if (calls.some(c => c.name === "transfer_records")) {
        if (calls.length !== 1) return calls.map(() => failed("Request a transfer separately."));
        return [await transfer(calls[0])];
      }
      const specs = calls.map(c => tools.get(c.name)?.spec);
      const writes = specs.filter(s => s && ["write", "destructive"].includes(s._meta["beam.x21labs.com/access"])).length;
      const progress = (n: number) => {
        if (calls.every(call => call.name === "web_search")) return t("Searching the web…");
        if (calls.every(call => call.name === "read_search_result")) return t("Reading pages…");
        const label = specs[0]?._meta["beam.x21labs.com/progress"];
        if (typeof label !== "string" || !specs.every(s => s === specs[0])) return;
        return label.slice(0, 64).replace("{count}", String(n)).replace(/ 1 (\w+)s$/, " 1 $1") + "…";
      };
      const changesLabel = (n: number) => n === 1 ? t("1 change…") : t("{0} changes…", n);
      update({ count: calls.length, label: writes ? t("Preparing ") + changesLabel(writes) : progress(calls.length),
        startedAt: performance.now() });
      const inverses: Inverse[] = [];
      let applied = false;
      const results: Result[] = calls.map(() => failed(deny));
      const byKey: Overlay = new Map();
      const pending: Staged[] = [];
      const sharedSources = new Set<Provider>();
      // Workers serialize their own RPCs. Independent read-only providers can
      // run concurrently without touching any staged overlay.
      const prefetch = new Map<number, Awaited<ReturnType<Server["call"]>> | null>();
      if (!writes) {
        const groups = new Map<Provider, number[]>();
        calls.forEach((c, i) => {
          const tool = tools.get(c.name);
          if (tool) groups.set(tool.provider, [...groups.get(tool.provider) ?? [], i]);
        });
        await Promise.all([...groups].map(async ([p, indexes]) => {
          for (const i of indexes) {
            const { server, spec } = tools.get(calls[i].name)!;
            try {
              await agentRequest("check", null, p, status.profile);
              signal.throwIfAborted();
              prefetch.set(i, await server.call(spec, JSON.parse(calls[i].args || "{}"), new Map()));
            } catch { prefetch.set(i, null); }
          }
        }));
      }
      for (const [i, c] of calls.entries()) {
        signal.throwIfAborted();
        try {
          const args = JSON.parse(c.args || "{}");
          if (search && (c.name === "web_search" || c.name === "read_search_result")) {
            searchUsed = true;
            await checkSearch();
            try {
              results[i] = await search.execute(c.name, args);
            } catch (reason) {
              signal.throwIfAborted();
              results[i] = searchFailure(reason);
            }
            continue;
          }
          if (c.name === clockTool.function.name) {
            results[i] = Object.keys(args).length ? failed("Invalid clock request.") :
              { summary: "Checked local time", value: localClock() };
            continue;
          }
          if (c.name === "suggest_open") {
            const [id, cmd] = String(args.command).split("/");
            const p = status.providers.find((p) => p.id === id && selected.has(p.id) && p.id !== side?.pluginId);
            const open = p && command(p, cmd, typeof args.argument === "string" ? args.argument : undefined);
            if (
              p &&
              open &&
              (args.reason === "explicit_open" || (!p.tools && args.reason === "manual_step"))
            ) {
              results[i] = {
                summary: p.name + " is ready to open. You can continue there.",
                open,
                value: { status: "manual", plugin: p.name, executed: false, reason: args.reason },
              };
            } else results[i] = failed("No handoff available. Answer directly or explain the limitation.");
            continue;
          }
          const tool = tools.get(c.name);
          if (!tool) {
            results[i] = failed("Unknown tool.");
            continue;
          }
          const { provider: p, spec, server } = tool;
          const access = spec._meta["beam.x21labs.com/access"];
          if (reconciling && access !== "search" && access !== "private" && !refreshed.has(p)) {
            results[i] = failed("Read this provider’s current saved records before proposing unfinished changes.");
            continue;
          }
          const key = toolCallKey(c.name, args);
          if (access !== "search" && duplicates.has(key)) {
            results[i] = failed("Already requested. Do not repeat.");
            continue;
          }
          if (access !== "search" && access !== "private") duplicates.add(key);
          await agentRequest("check", null, p, status.profile);
          signal.throwIfAborted();
          const reply = prefetch.has(i) ? prefetch.get(i) : await server.call(
            spec,
            args,
            access === "search" || access === "private" ? new Map() : byKey,
          );
          if (!reply) throw Error();
          const change = reply._meta?.["beam.x21labs.com/change"];
          if (reply.isError) {
            // Never expose worker exceptions or local paths.
            results[i] = {
              error: "Operation failed. Ask the user to check the activity card.",
              summary: "Couldn’t finish this action. Check the item and try again.",
            };
            continue;
          }
          if (access === "search" || access === "private") {
            const value = reply.structuredContent.data;
            const text = JSON.stringify(value, null, 2);
            if (change || !text || text.length > limit) {
              results[i] = failed("Narrow the search or choose a smaller document.");
              continue;
            }
            await agentRequest("check", null, p, status.profile);
            refreshed.add(p);
            sharedSources.add(p);
            results[i] = { summary: "Read approved results from " + p.name, value };
            continue;
          }
          if (!change || typeof change.label !== "string" || typeof change.detail !== "string") throw Error();
          const { effect } = change;
          if (effect.kind === "storage") {
            const k = p.id + ":" + effect.key;
            if (effect.after !== null && typeof effect.after !== "string") throw Error();
            byKey.set(k, effect.after);
          }
          const danger = access === "destructive" || effect.kind === "trash" || effect.action === "trash";
          // Derive the affected paths independently of the worker's proposed copy.
          let { label, detail } = change;
          let preview = validToolReview(change.review) ? change.review : undefined;
          if (effect.kind === "folder") {
            const snapshot = await agentRequest<{ revision: string; items: string[] }>(
              "folder",
              effect,
              p,
              status.profile,
            );
            if (snapshot.revision !== effect.revision) throw Error();
            const trash = effect.action === "trash";
            const action = trash ? t("Trash folder") : t("Move folder");
            label = action + " · " + effect.folder;
            const destination = [effect.parent, effect.name].filter(Boolean).join("/");
            const verified = toolReview({
              action, title: String(effect.folder),
              summary: [trash ? t("Move to Trash") : t("To ") + destination,
                t(snapshot.items.length === 1 ? "{0} file" : "{0} files", snapshot.items.length)],
              sections: [{ kind: "list", title: t("Affected files"), items: snapshot.items.map(label => ({ label })) }],
            });
            preview = verified.review;
            detail = verified.detail;
          }
          const title = effect.title ?? (reply.structuredContent?.data as { title?: unknown })?.title;
          pending.push({
            i,
            provider: p,
            effect,
            danger,
            label: p.name + " · " + label,
            detail,
            review: preview,
            argument: typeof title === "string" ? title : undefined,
          });
        } catch {
          results[i] = failed("Tool unavailable or invalid arguments. Check permissions and inputs.");
        }
      }

      // Track every ticket until consumed, including revised proposals. If staging
      // fails partway through a batch, the earlier tickets still need cancellation.
      const outstanding = new Map<string, Provider>();
      const stage = async (provider: Provider, effect: Staged["effect"]) => {
        signal.throwIfAborted();
        const ticket = await agentRequest<string>("stage", effect, provider, status.profile);
        outstanding.set(ticket, provider);
        return ticket;
      };
      try {
        const changes = [];
        for (const item of pending) {
          changes.push({ ...item, ticket: await stage(item.provider, item.danger ? { ...item.effect, undoable: false } : item.effect) });
        }
        const ordinary = changes.filter((c) => !c.danger);
        const chosen = new Set<number>();
        if (ordinary.length) {
          const selection = await ask(
            {
              title: t("Review changes"),
              description: ordinary.length === 1 ? t("Check the proposed change before applying it.") :
                t("Uncheck any changes you want to skip."),
              confirm: t("Apply"),
              entries: ordinary.map(reviewEntry),
            },
            signal,
          );
          for (const index of selection) chosen.add(ordinary[index].i);
        }
        const reviewed = new Set<number>();
        const skipped = new Set<string>();
        const expected = new Map<string, unknown>();
        for (const item of changes) {
          signal.throwIfAborted();
          const { i, provider: p, effect } = item;
          const k = effect.kind === "storage" ? p.id + ":" + effect.key : undefined;
          if (k && !expected.has(k)) expected.set(k, effect.before);
          if (item.danger && !reviewed.has(i)) {
            const group = deletionId(effect) ? changes.filter(other =>
              other.danger && other.provider.id === p.id && calls[other.i].name === calls[i].name &&
              other.effect.key === effect.key && deletionId(other.effect)) : [item];
            const answer = await ask(group.length > 1 ? {
              title: t("Review deletions · ") + p.name,
              description: t("Choose which items to delete. This cannot be undone."),
              entries: group.map(reviewEntry), confirm: t("Delete"), danger: true,
            } : {
              title: t("Review destructive action"), description: t("This action cannot be undone in Beam."),
              entries: [reviewEntry(item)], confirm: t("Confirm"), danger: true,
            }, signal);
            for (const entry of group) reviewed.add(entry.i);
            for (const index of answer) chosen.add(group[index].i);
          }
          if (!chosen.has(i)) {
            if (k) skipped.add(k);
            continue;
          }
          try {
            let ticket = item.ticket;
            let appliedEffect = effect;
            if (k && skipped.has(k)) {
              // Rebuild a selected edit from current storage, never commit the
              // combined snapshot that still contains an unchecked change.
              const { server, spec } = tools.get(calls[i].name)!;
              const fresh = await server.call(spec, JSON.parse(calls[i].args), new Map());
              const replacement = fresh._meta?.["beam.x21labs.com/change"];
              if (
                !replacement ||
                typeof replacement.label !== "string" || typeof replacement.detail !== "string" ||
                replacement.effect.kind !== "storage" ||
                replacement.effect.key !== effect.key
              )
                throw Error();
              // Unchecking a sibling changes the snapshot. Reuse approval only
              // for the same reviewed deletion on the expected storage version.
              const updated = reviewEntry({
                ...item, effect: replacement.effect, label: p.name + " · " + replacement.label, detail: replacement.detail,
                review: validToolReview(replacement.review) ? replacement.review : undefined,
              });
              const sameDeletion = item.danger && deletionId(effect) && deletionId(effect) === deletionId(replacement.effect) &&
                expected.get(k) === replacement.effect.before && item.label === updated.label &&
                item.detail === updated.detail && JSON.stringify(item.review) === JSON.stringify(updated.review);
              if (
                !sameDeletion && !(
                  await ask(
                    {
                      title: t("Review updated change"),
                      description: t("An earlier change was skipped. Check the revised proposal."),
                      entries: [updated],
                      confirm: item.danger ? t("Confirm") : t("Apply"),
                      danger: item.danger,
                    },
                    signal,
                  )
                ).length
              )
                continue;
              item.label = updated.label;
              appliedEffect = replacement.effect;
              ticket = await stage(p, item.danger ? { ...replacement.effect, undoable: false } : replacement.effect);
            }
            signal.throwIfAborted();
            if (run) update({ ...run, label: progress(chosen.size) ?? t("Applying ") + changesLabel(chosen.size) });
            const { token, change } = await agentRequest<{ token: string | null; change: DataChange }>(
              "commit", ticket, p, status.profile);
            publishChange(change);
            if (k) expected.set(k, appliedEffect.after);
            if (!applied) {
              this.forget(chatId);
              applied = true;
            }
            if (typeof token === "string") {
              if (this.controller.signal.aborted) void agentRequest("cancel", token, p, status.profile).catch(() => {});
              else {
                inverses.push({ token, provider: p, profile: status.profile, label: item.label });
                this.batches.set(chatId, inverses);
              }
            }
            outstanding.delete(ticket);
            results[i] = {
              summary: item.label,
              changedData: true, value: { applied: true },
              open: item.danger || p.id === side?.pluginId || !p.primaryCommand
                ? undefined : command(p, p.primaryCommand, item.argument),
            };
          } catch {
            if (k) skipped.add(k);
            results[i] = failed("Change could not be applied. Refresh the source and review again.");
          }
        }
      } finally {
        await Promise.allSettled(
          [...outstanding].map(([ticket, provider]) =>
            agentRequest("cancel", ticket, provider, status.profile),
          ),
        );
      }
      // Access may have been revoked while another plugin's review was open.
      await Promise.all([...sharedSources].map((p) => agentRequest("check", null, p, status.profile)));
      return results;
    };
    port.onmessage = async ({ data }) => {
      if (data.type === "stop") return close();
      if (busy) return;
      busy = true;
      try {
        if (data.type === "summary-approval") {
          const choice = await ask({
            title: t("Continue summarizing?"),
            description: t("Beam AI needs up to 8 more model requests to summarize this conversation. Your provider may charge for them."),
            confirm: t("Continue"),
          }, signal);
          if (!signal.aborted) port.postMessage({ value: choice.length > 0 });
          return;
        }
        if (data.type === "pages") {
          const pages = await readPages(data.urls, data.scope, signal, data.follow);
          if (!signal.aborted) port.postMessage({ value: pages });
          return;
        }
        const value = data.type === "list" ? await discover(data.reconcile === true, data.mentions ?? [])
          : data.type === "select" ? await select(data.selection) : await batch(data.calls);
        if (status?.enabled) await checkAccess();
        port.postMessage({ value });
      } catch {
        port.postMessage({ error: inactive });
      } finally {
        update();
        busy = false;
      }
    };
  }
}
