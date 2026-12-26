import { t } from "../i18n.ts";
import { Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { commands, type CatalogPlugin_Serialize as Entry, type InstallProgress, type PluginChange,
  type PluginSettings, type PluginUpdateProgress } from "../bindings";
import { errorMessage } from "../preferences-client";
import { reserveDownloads, updateSummary } from "./updates";
import { usePluginCatalog } from "./usePluginCatalog";

export type Transfer = {
  entry: Entry;
  batch: boolean;
  progress: InstallProgress | { stage: "queued" | "finished" | "complete" } | { stage: "failed"; message: string };
};

export function usePlugins(browsing: boolean) {
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const active = useRef(new Set<string>());
  const [summary, setSummary] = useState<ReturnType<typeof updateSummary>>();
  useEffect(() => {
    if (!summary || summary.failed.length) return;
    const timeout = window.setTimeout(() => setSummary(undefined), 5000);
    return () => window.clearTimeout(timeout);
  }, [summary]);

  const [settings, setSettings] = useState<PluginSettings>();
  const [error, setError] = useState("");
  const [exclusive, setExclusive] = useState(false);
  const queue = useRef(Promise.resolve());

  const enqueue = useCallback((action: () => Promise<PluginSettings | null>, clear = true, context = "") => {
    const pending = queue.current.then(async () => {
      if (clear) setError("");
      try {
        const next = await action();
        if (!next) return false;
        setSettings(next);
        return true;
      } catch (reason) {
        setError(context + errorMessage(reason));
        return false;
      }
    });
    queue.current = pending.then(() => {});
    return pending;
  }, []);

  // Network requests may resolve out of order. Only publish settings read in
  // the same queue as local edits, never an older snapshot from a download.
  const refresh = useCallback(() => enqueue(() => commands.pluginSettings(), false), [enqueue]);
  useEffect(() => {
    void refresh();
    const stop = listen("beam://plugins-changed", () => void refresh()).catch((reason) => {
      setError(errorMessage(reason));
    });
    const failures = listen<string>("beam://plugin-install-failed", event => setError(event.payload))
      .catch(reason => setError(errorMessage(reason)));
    return () => {
      void stop.then(unlisten => unlisten?.());
      void failures.then(unlisten => unlisten?.());
    };
  }, [refresh]);

  function update(change: PluginChange) {
    return enqueue(() => commands.updatePlugins(change));
  }
  function setCommandAlias(id: string, alias: string) {
    return update({ kind: "command", id, options: { alias, enabled: true } });
  }

  async function runPluginAction(action: () => Promise<PluginSettings | null>, context = "") {
    if (exclusive || active.current.size) return false;
    setExclusive(true);
    setSummary(undefined);
    try {
      return await enqueue(action, true, context);
    } finally {
      setExclusive(false);
    }
  }

  function installFromFile() {
    return runPluginAction(() => commands.installPluginFromFile(), t("Couldn’t install this file. "));
  }

  function start(requested: Entry[], batch: boolean) {
    if (exclusive) return [];
    const entries = reserveDownloads(active.current, requested);
    if (entries.length) {
      const ids = new Set(entries.map(entry => entry.id));
      setTransfers(current => [
        ...current.filter(t => !ids.has(t.entry.id)),
        ...entries.map((entry): Transfer => ({ entry, batch, progress: { stage: "queued" } })),
      ]);
    }
    return entries;
  }

  function report(entry: Entry, progress: Transfer["progress"]) {
    setTransfers(current => current.map(t => t.entry.id === entry.id ? { ...t, progress } : t));
  }

  function dismissTransfer(id: string) {
    setTransfers(current => current.filter(t => t.entry.id !== id));
  }

  async function installFromCatalog(entry: Entry) {
    if (!start([entry], false).length) return;
    const channel = new Channel<InstallProgress>();
    channel.onmessage = progress => report(entry, progress);
    try {
      const installed = await commands.installPluginFromCatalog(entry.id, entry.version, channel);
      channel.onmessage = () => {};
      if (!installed) return dismissTransfer(entry.id);
      await refresh();
      const complete = { stage: "complete" } as const;
      report(entry, complete);
      window.setTimeout(() => setTransfers(current => current.filter(t => t.progress !== complete)), 2500);
    } catch (reason) {
      const action = entry.action === "Update" ? t("update") : t("install");
      report(entry, { stage: "failed", message: t("Couldn’t {0} {1} v{2}. ", action, entry.name, entry.version) + errorMessage(reason) });
    } finally {
      channel.onmessage = () => {};
      active.current.delete(entry.id);
    }
  }

  const batching = transfers.some(t => t.batch);
  async function updateAll(requested: Entry[]) {
    if (batching) return;
    const entries = start(requested, true);
    if (!entries.length) return;
    setSummary(undefined);
    const channel = new Channel<PluginUpdateProgress>();
    channel.onmessage = ({ index, progress }) => {
      if (entries[index]) report(entries[index], progress ?? { stage: "finished" });
    };
    try {
      const targets = entries.map(({ id, version }) => ({ id, version }));
      const result = await commands.updatePluginsFromCatalog(targets, channel);
      setSummary(updateSummary(entries, result));
    } catch (reason) {
      setError(t("Couldn’t update plugins. ") + errorMessage(reason));
    } finally {
      channel.onmessage = () => {};
      await refresh();
      for (const entry of entries) active.current.delete(entry.id);
      setTransfers(current => current.filter(t => !t.batch));
    }
  }

  function uninstallPlugin(pluginId: string, purgeData: boolean) {
    return runPluginAction(() => commands.uninstallPlugin(pluginId, purgeData));
  }

  const pending = new Set(transfers.filter(t => !["complete", "failed"].includes(t.progress.stage)).map(t => t.entry.id));
  const catalog = usePluginCatalog(settings?.modules, pending.size > 0, browsing);
  return {
    settings,
    catalog,
    error,
    busy: exclusive || pending.size > 0,
    canDownload: (id: string) => !exclusive && !pending.has(id),
    batching,
    transfers,
    dismissTransfer,
    summary,
    clearSummary: () => setSummary(undefined),
    updateAll,
    update,
    setError,
    setCommandAlias,
    installFromFile,
    installFromCatalog,
    uninstallPlugin,
  };
}

export type State = ReturnType<typeof usePlugins>;
