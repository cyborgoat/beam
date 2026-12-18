import { Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { commands, type CatalogPlugin_Serialize as Entry, type InstallProgress, type PluginChange,
  type PluginSettings, type PluginUpdateProgress } from "../bindings";
import { errorMessage } from "../preferences-client";
import { updateSummary } from "./updates";

export type Transfer = {
  name: string;
  update: boolean;
  position?: string;
  progress: InstallProgress | { stage: "connecting" | "complete" };
};

export function usePlugins() {
  const [transfer, setTransfer] = useState<Transfer>();
  const [summary, setSummary] = useState<ReturnType<typeof updateSummary>>();
  useEffect(() => {
    if (!summary || summary.failed.length) return;
    const timeout = window.setTimeout(() => setSummary(undefined), 5000);
    return () => window.clearTimeout(timeout);
  }, [summary]);
  useEffect(() => {
    if (transfer?.progress.stage !== "complete") return;
    const timeout = window.setTimeout(() => setTransfer(undefined), 2500);
    return () => window.clearTimeout(timeout);
  }, [transfer]);

  const [settings, setSettings] = useState<PluginSettings>();
  const [error, setErrorMessage] = useState("");
  const [failedEntry, setFailedEntry] = useState<Entry>();
  const setError = useCallback((message: string) => {
    setErrorMessage(message);
    setFailedEntry(undefined);
  }, []);
  const [busy, setBusy] = useState(false);
  const queue = useRef(Promise.resolve());

  const enqueue = useCallback((action: () => Promise<PluginSettings | null>, clear = true, context = "", entry?: Entry) => {
    const pending = queue.current.then(async () => {
      if (clear) setError("");
      try {
        const next = await action();
        if (!next) return false;
        setSettings(next);
        return true;
      } catch (reason) {
        setErrorMessage(context + errorMessage(reason));
        setFailedEntry(entry);
        return false;
      }
    });
    queue.current = pending.then(() => {});
    return pending;
  }, [setError]);

  useEffect(() => {
    const refresh = () => void enqueue(() => commands.pluginSettings(), false);
    refresh();
    const stop = listen("beam://plugins-changed", refresh).catch((reason) => {
      setError(errorMessage(reason));
    });
    const failures = listen<string>("beam://plugin-install-failed", event => setError(event.payload))
      .catch(reason => setError(errorMessage(reason)));
    return () => {
      void stop.then(unlisten => unlisten?.());
      void failures.then(unlisten => unlisten?.());
    };
  }, [enqueue, setError]);

  function update(change: PluginChange) {
    return enqueue(() => commands.updatePlugins(change));
  }
  function setCommandAlias(id: string, alias: string) {
    return update({ kind: "command", id, options: { alias, enabled: true } });
  }

  async function runPluginAction(action: () => Promise<PluginSettings | null>, context = "", entry?: Entry) {
    setBusy(true);
    setSummary(undefined);
    try {
      return await enqueue(action, true, context, entry);
    } finally {
      setBusy(false);
    }
  }

  function installFromFile() {
    return runPluginAction(() => commands.installPluginFromFile(), "Couldn’t install this file. ");
  }

  async function installFromCatalog(entry: Entry) {
    const info = { name: entry.name, update: entry.action === "Update" };
    const channel = new Channel<InstallProgress>();
    setTransfer({ ...info, progress: { stage: "connecting" } });
    channel.onmessage = progress => setTransfer({ ...info, progress });
    const ok = await runPluginAction(
      () => commands.installPluginFromCatalog(entry.id, entry.version, channel),
      `Couldn’t ${info.update ? "update" : "install"} ${entry.name} v${entry.version}. `, entry,
    );
    channel.onmessage = () => {};
    setTransfer(ok ? { ...info, progress: { stage: "complete" } } : undefined);
  }

  async function updateAll(entries: Entry[]) {
    if (!entries.length || busy) return;
    const channel = new Channel<PluginUpdateProgress>();
    const showProgress = ({ index, progress }: PluginUpdateProgress) => {
      setTransfer({
        name: entries[index].name,
        update: true,
        position: `${index + 1} of ${entries.length}`,
        progress: progress ?? { stage: "connecting" },
      });
    };
    channel.onmessage = showProgress;
    showProgress({ index: 0, progress: null });
    try {
      await runPluginAction(async () => {
        const targets = entries.map(({ id, version }) => ({ id, version }));
        const result = await commands.updatePluginsFromCatalog(targets, channel);
        setSummary(updateSummary(entries, result));
        return result.settings;
      }, "Couldn’t update plugins. ");
    } finally {
      channel.onmessage = () => {};
      setTransfer(undefined);
    }
  }

  function uninstallPlugin(pluginId: string, purgeData: boolean, hideBundled = true) {
    return runPluginAction(() => commands.uninstallPlugin(pluginId, purgeData, hideBundled));
  }

  return {
    settings,
    error,
    failedEntry,
    busy,
    transfer,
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
