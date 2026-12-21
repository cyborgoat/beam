import { agentRequest, type Provider, type Status } from "./access";
import { ask } from "./Review";
import { connection, type Overlay, type Spec } from "./mcp";
import type { Call, Result } from "../../packages/ai-chat/src/agent";

type Server = Awaited<ReturnType<typeof connection>>;
type Tool = { provider: Provider; server: Server; spec: Spec };
type Staged = {
  i: number;
  label: string;
  detail: string;
  effect: Record<string, unknown>;
  provider: Provider;
  danger: boolean;
  argument?: string;
};
const failed = (summary: string): Result => ({ error: summary, summary });
const deny = "Declined. Do not retry.";
const inactive = "Access changed. Start another turn.";
const limit = 64000;

// Treat unknown data shapes as private even if a provider labels a tool as search.
function limitedResult(value: unknown, depth = 0): boolean {
  if (depth > 4) return false;
  if (typeof value === "string") return value.length <= 256;
  if (typeof value === "number" || typeof value === "boolean" || value === null) return true;
  if (Array.isArray(value)) return value.length <= 100 && value.every((v) => limitedResult(v, depth + 1));
  return (
    typeof value === "object" &&
    Object.entries(value).every(
      ([k, v]) =>
        /^(id|name|title|list|tags|path|modified|dueDate|priority|completed|folders|lists|defaultList|total|tasks|notes)$/.test(
          k,
        ) &&
        (k !== "notes" || (Array.isArray(v) && v.every((item) => item && typeof item === "object"))) &&
        limitedResult(v, depth + 1),
    )
  );
}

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

export class Broker {
  private readonly controller = new AbortController();
  private readonly shared = new Set<string>();

  dispose() {
    this.controller.abort();
  }

  attach(port: MessagePort, chatId: string, bootstrap: string) {
    const controller = new AbortController();
    const signal = controller.signal;
    const tools = new Map<string, Tool>();
    const blocked = new Set<string>();
    let status: Status;
    let count = 0,
      round = 0;
    let busy = false;
    const duplicates = new Set<string>();
    const close = () => {
      controller.abort();
      this.controller.signal.removeEventListener("abort", close);
      port.close();
    };
    if (this.controller.signal.aborted) return close();
    this.controller.signal.addEventListener("abort", close, { once: true });
    const discover = async () => {
      status = await agentRequest("status");
      if (!status.enabled) return [];
      status.providers = status.providers.filter((p) => p.selected);
      const definitions = [];
      for (const provider of status.providers.filter((p) => p.tools)) {
        signal.throwIfAborted();
        try {
          const server = await connection(provider, { signal, profile: status.profile, bootstrap });
          for (const spec of server.tools) {
            const name = provider.id + "__" + spec.name;
            if (
              tools.has(name) ||
              !/^[a-z0-9_-]{1,64}$/.test(name) ||
              typeof spec.description !== "string" ||
              !spec.inputSchema?.properties ||
              !["search", "private", "write", "destructive"].includes(spec._meta?.["beam.x21labs.com/access"])
            )
              continue;
            tools.set(name, { provider, server, spec });
            definitions.push({
              type: "function",
              function: { name, description: spec.description, parameters: spec.inputSchema },
            });
          }
        } catch {
          /* One invalid extension must not break other integrations. */
        }
      }
      const fallback = status.providers.flatMap((p) =>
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
      return definitions.slice(0, 100);
    };
    const authorize = async (p: Provider) => {
      const key = [chatId, status.profile, p.id, p.source].join(":");
      if (blocked.has(key)) return false;
      if (!p.allowed) {
        if (
          !(
            await ask(
              {
                title: "Allow " + p.name + " tools?",
                description:
                  "Grant this installed version access to its own data for AI requests. You can revoke access in AI settings. Changes require review.",
                confirm: "Allow",
              },
              signal,
            )
          ).length
        ) {
          blocked.add(key);
          return false;
        }
        await agentRequest("grant", true, p, status.profile);
        p.allowed = true;
      }
      await agentRequest("check", null, p, status.profile);
      if (!this.shared.has(key)) {
        const accepted = await ask(
          {
            title: "Share limited results from " + p.name + "?",
            description:
              "This conversation can send matching titles, tags, dates, group names and identifiers to " +
              status.model +
              " at " +
              status.endpoint +
              ". Private text requires a separate review.",
            confirm: "Allow for this chat",
          },
          signal,
        );
        if (!accepted.length) {
          blocked.add(key);
          return false;
        }
        this.shared.add(key);
      }
      return true;
    };
    const batch = async (calls: Call[]) => {
      if (!status?.enabled || ++round > 8 || (count += calls.length) > 24) throw Error("Tool limit reached.");
      const results: Result[] = calls.map(() => failed(deny));
      const byKey: Overlay = new Map();
      const pending: Staged[] = [];
      const sharedSources = new Set<Provider>();
      for (const [i, c] of calls.entries()) {
        signal.throwIfAborted();
        try {
          const args = JSON.parse(c.args || "{}");
          if (c.name === "suggest_open") {
            const [id, cmd] = String(args.command).split("/");
            const p = status.providers.find((p) => p.id === id);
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
          const key = JSON.stringify([c.name, args]);
          if (access !== "search" && duplicates.has(key)) {
            results[i] = failed("Already requested. Do not repeat.");
            continue;
          }
          if (access !== "search" && access !== "private") duplicates.add(key);
          if (!(await authorize(p))) continue;
          const reply = await server.call(
            spec,
            args,
            access === "search" || access === "private" ? new Map() : byKey,
          );
          const change = reply._meta?.["beam.x21labs.com/change"];
          if (reply.isError) {
            // Provider errors can contain local paths. Keep them in the local UI.
            results[i] = {
              error: "Operation failed. Ask the user to check the activity card.",
              summary: String(reply.content?.[0]?.text || "Tool failed").slice(0, 300),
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
            if (
              (access === "private" || reply.privateRead || !limitedResult(value)) &&
              !(
                await ask(
                  {
                    title: "Share this content?",
                    description: p.name + " → " + status.model + " at " + status.endpoint,
                    confirm: "Share once",
                    text,
                  },
                  signal,
                )
              ).length
            )
              continue;
            await agentRequest("check", null, p, status.profile);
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
          if (effect.kind === "folder") {
            const snapshot = await agentRequest<{ revision: string; items: string[] }>(
              "folder",
              effect,
              p,
              status.profile,
            );
            if (snapshot.revision !== effect.revision) throw Error();
            label = (effect.action === "trash" ? "Trash folder · " : "Move folder · ") + effect.folder;
            const destination = [effect.parent, effect.name].filter(Boolean).join("/");
            detail =
              (effect.action === "trash" ? "Move to Trash" : "Destination · " + destination) +
              "\n" +
              snapshot.items.length +
              " notes\n" +
              snapshot.items.join("\n");
          }
          const title = effect.title ?? (reply.structuredContent?.data as { title?: unknown })?.title;
          pending.push({
            i,
            provider: p,
            effect,
            danger,
            label: p.name + " · " + label,
            detail,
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
          changes.push({ ...item, ticket: await stage(item.provider, item.effect) });
        }
        const ordinary = changes.filter((c) => !c.danger);
        const chosen = new Set<number>();
        if (ordinary.length) {
          const selection = await ask(
            {
              title: "Review changes",
              description:
                "Choose what to apply. Changes that depend on skipped items will be checked again.",
              confirm: "Apply",
              entries: ordinary,
            },
            signal,
          );
          for (const index of selection) chosen.add(ordinary[index].i);
        }
        const skipped = new Set<string>();
        for (const item of changes) {
          signal.throwIfAborted();
          const { i, provider: p, effect } = item;
          const k = effect.kind === "storage" ? p.id + ":" + effect.key : undefined;
          if (item.danger) {
            const answer = await ask(
              {
                title: item.label,
                description: "Review this action separately.",
                text: item.detail,
                confirm: "Confirm",
                danger: true,
              },
              signal,
            );
            if (answer.length) chosen.add(i);
          }
          if (!chosen.has(i)) {
            if (k) skipped.add(k);
            continue;
          }
          try {
            let ticket = item.ticket;
            if (k && skipped.has(k)) {
              // Rebuild a selected edit from current storage, never commit the
              // combined snapshot that still contains an unchecked change.
              const { server, spec } = tools.get(calls[i].name)!;
              const fresh = await server.call(spec, JSON.parse(calls[i].args), new Map());
              const replacement = fresh._meta?.["beam.x21labs.com/change"];
              if (
                !replacement ||
                replacement.effect.kind !== "storage" ||
                replacement.effect.key !== effect.key
              )
                throw Error();
              if (
                !(
                  await ask(
                    {
                      title: "Review updated change",
                      description: p.name + " · " + replacement.label,
                      text: replacement.detail,
                      confirm: "Apply",
                      danger: item.danger,
                    },
                    signal,
                  )
                ).length
              )
                continue;
              ticket = await stage(p, replacement.effect);
            }
            signal.throwIfAborted();
            await agentRequest("commit", ticket, p, status.profile);
            outstanding.delete(ticket);
            const suggestion = command(p, "list", item.argument);
            results[i] = {
              summary: item.label,
              value: { applied: true, operation: calls[i].name },
              open: item.danger ? undefined : suggestion,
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
        const value = data.type === "list" ? await discover() : await batch(data.calls);
        if (status?.enabled) {
          const now = await agentRequest("status");
          if (
            !now.enabled ||
            now.profile !== status.profile ||
            status.providers.some(
              (p) =>
                !now.providers.some(
                  (current) => current.id === p.id && current.revision === p.revision && current.selected,
                ),
            )
          )
            throw Error(inactive);
        }
        port.postMessage({ value });
      } catch {
        port.postMessage({ error: inactive });
      } finally {
        busy = false;
      }
    };
  }
}
