import { useEffect, useMemo, useState } from "react";
import type { SearchResult } from "@beam/plugin-sdk";
import { commands, type CommandRow, type LauncherResponse, type LiveBundle, type SearchScope } from "../bindings";
import { SANDBOX_BOOTSTRAP } from "./sandbox";

type Search = { term: string; scope: SearchScope };
type LiveRow = CommandRow & { provider: Provider; result: SearchResult; priority: boolean };
type Rows = LauncherResponse["rows"];
export const isLiveRow = (row: object): row is LiveRow => "provider" in row;

// This worker has no command RPC dispatcher. Only result messages can cross
// the boundary. In particular a plugin cannot self-activate a returned action.
class Provider {
  private worker: Worker;
  private sequence = 0;
  private timer?: number;
  private finish?: (rows: LiveRow[]) => void;
  private stopped = false;
  private items;

  constructor(readonly bundle: LiveBundle) {
    const { code, preferences, aliases, items } = bundle;
    this.items = new Map(items.map(item => [item.id, item]));
    const url = URL.createObjectURL(new Blob([SANDBOX_BOOTSTRAP, "\n", code], { type: "text/javascript" }));
    try {
      this.worker = new Worker(url, { name: "beam-search-" + bundle.id });
    } finally { URL.revokeObjectURL(url); }
    this.worker.onerror = this.worker.onmessageerror = () => this.stop();
    this.worker.postMessage({ type: "beam.search.init", snapshot: { preferences, aliases, items } });
  }

  stop() {
    this.stopped = true;
    this.worker.terminate();
    this.worker.onmessage = null;
    this.finish?.([]);
    this.finish = undefined;
    window.clearTimeout(this.timer);
  }

  search(query: string, itemId?: string, argument?: string): Promise<LiveRow[]> {
    if (this.stopped) return Promise.resolve([]);
    this.finish?.([]);
    const sequence = ++this.sequence;
    // Typing more characters mustn't keep a wedged worker alive.
    this.timer ??= window.setTimeout(() => this.stop(), 1000);
    return new Promise(resolve => {
      this.finish = resolve;
      this.worker.onmessage = ({ data }) => {
        if (data?.type !== "beam.results" || data.sequence !== sequence || !this.finish) return;
        window.clearTimeout(this.timer);
        this.timer = undefined;
        this.finish = undefined;
        const rows: LiveRow[] = [];
        if (Array.isArray(data.results)) {
          for (const result of data.results.slice(0, 20)) {
            const row = this.row(result, query);
            if (row && (!itemId || row.result.id === itemId) && !rows.some(r => r.id === row.id)) rows.push(row);
          }
        }
        resolve(rows);
      };
      this.worker.postMessage({ type: "beam.search", sequence, query, itemId, argument });
    });
  }

  private row(result: SearchResult, query: string): LiveRow | undefined {
    const { id, source, revision, name, aliases, icon } = this.bundle;
    if (!result || typeof result.id !== "string" || typeof result.title !== "string" ||
        !result.title.trim() || result.title.length > 512 ||
        (result.subtitle != null && (typeof result.subtitle !== "string" || result.subtitle.length > 2048)) ||
        (result.label != null && (typeof result.label !== "string" || result.label.length > 80))) return;
    const item = this.items.get(result.id);
    if (!item && !Object.hasOwn(aliases, result.id)) return;
    const alias = item?.alias ?? aliases[result.id];
    const instant = result.instant === true;
    const priority = instant || result.title.toLowerCase() === query.toLowerCase() || !!alias && alias.toLowerCase() === query.split(/\s/, 1)[0].toLowerCase();
    if (result.action && !["copy", "url", "prompt"].includes(result.action.kind)) return;
    return {
      id: "beam." + id + "/" + result.id, plugin: id, source, group: name, version: revision,
      name: result.title, subtitle: result.subtitle ?? "", icon: result.hideIcon ? "" : item?.icon ?? icon,
      kind: instant ? "instant" : "command", alias_hint: null, plugin_match: null,
      actions: result.action ? [{ id: "run", label: result.label || "Open" }] : [],
      provider: this, result, priority,
    };
  }

  async run(row: LiveRow, query: string, argument?: string) {
    const { id, generation, revision } = this.bundle;
    const result = argument === undefined ? row.result : (await this.search(query, row.result.id, argument))[0]?.result;
    if (this.stopped || !result?.action) throw new Error("Search result expired. Try again.");
    return commands.liveSearchAction(id, result.id, revision, generation, result.action);
  }

  async favorites(ids: string[], current: () => boolean) {
    const rows: LiveRow[] = [];
    const prefix = "beam." + this.bundle.id + "/";
    for (const full of ids) {
      if (!current()) break;
      const id = full.slice(prefix.length);
      if (full.startsWith(prefix) && this.items.has(id)) rows.push(...await this.search("", id));
    }
    return rows;
  }
}

export function useLiveSearch(active: boolean, revision: object, search: Search, pins: string[] | undefined, base: Rows) {
  const [providers, setProviders] = useState<Provider[]>();
  const [settled, settle] = useState<Search>();
  // Paint indexed results immediately. Give an unselected Enter a short window
  // to pick up instant answers before falling through to an app or web action.
  useEffect(() => {
    if (!active || !search.term || search.scope !== "all") return;
    const deadline = window.setTimeout(() => settle(search), 100);
    return () => window.clearTimeout(deadline);
  }, [active, search]);
  const [reply, setReply] = useState<{ search: Search; providers: Provider[]; rows: LiveRow[] }>();
  useEffect(() => {
    let valid = true;
    const loaded: Provider[] = [];
    setProviders(undefined);
    setReply(undefined);
    settle(undefined);
    if (active) void commands.liveSearchBundles().then(bundles => {
      if (!valid) return;
      for (const bundle of bundles) {
        try { loaded.push(new Provider(bundle)); } catch { /* Native search stays available. */ }
      }
      setProviders(loaded);
    }).catch(() => { if (valid) setProviders([]); });
    return () => { valid = false; loaded.forEach(p => p.stop()); };
  }, [active, revision]);

  const favorites = search.term ? undefined : pins;
  useEffect(() => {
    if (!active || !providers?.length || search.scope !== "all") return;
    let valid = true;
    const replies = new Map<Provider, LiveRow[]>();
    for (const p of providers) {
      void (search.term ? p.search(search.term) : p.favorites(favorites ?? [], () => valid)).then(rows => {
        if (!valid) return;
        replies.set(p, rows);
        if (replies.size === providers.length) settle(search);
        setReply({ search, providers, rows: providers.flatMap(provider => replies.get(provider) ?? []) });
      });
    }
    return () => { valid = false; };
  }, [active, providers, search, favorites]);

  const rows = useMemo(() => {
    if (!active || reply?.search !== search || reply.providers !== providers || !reply.rows.length) return base;
    const live = reply.rows;
    const ids = new Set(live.map(item => item.id));
    const native = base.filter(({ item }) => !("id" in item && ids.has(item.id)));
    if (!search.term) {
      const byId = new Map([...native.map(r => r.item), ...live].map(item => ["id" in item ? item.id : item.path, item]));
      return (pins ?? []).flatMap(id => {
        const item = byId.get(id);
        return item ? [item] : [];
      }).map((item, index) => ({ item, heading: index ? null : "Favorites" }));
    }
    const group = (priority: boolean, title: string) => live.filter(row => row.priority === priority)
      .map((item, index) => ({ item, heading: index ? null : title }));
    const top = group(true, "Top Results");
    const other = group(false, "Commands");
    if (top.length && native[0]?.heading === "Top Results") native[0] = { ...native[0], heading: null };
    return [...top, ...native, ...other];
  }, [active, reply, search, providers, base, pins]);
  const pending = active && !!search.term && search.scope === "all" && providers?.length !== 0 && settled !== search;
  return { rows, pending };
}
