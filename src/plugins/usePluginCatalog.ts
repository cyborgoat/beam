import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { commands, type CatalogPlugin_Serialize as Entry, type ModuleInfo } from "../bindings";
import { errorMessage } from "../preferences-client";
import { cacheCatalogIcons } from "./catalogIcons";
import { availableUpdates } from "./updates";

const checkInterval = 15 * 60_000;

// The sidebar and plugin manager share one catalog, including its native version checks.
export function usePluginCatalog(modules: ModuleInfo[] | undefined, downloading: boolean, browsing: boolean) {
  const [catalog, setCatalog] = useState<{ entries: Entry[]; versions: Map<string, string> }>();
  const [registry, setRegistry] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const installed = modules?.filter(item => item.source !== "builtin");
  const versions = JSON.stringify(installed?.map(item => [item.id, item.version]));
  const request = useRef<{ versions: string; nextCheck: number } | null>(null);
  // An Update action only applies to the installed version the host compared.
  // A file install can replace it while a check is pending or the registry is offline.
  const updates = useMemo(() => availableUpdates(
    modules?.filter(item => catalog?.versions.get(item.id) === item.version) ?? [],
    catalog?.entries ?? [],
  ), [modules, catalog]);

  async function refresh(force = false) {
    if (!modules || downloading || (!browsing && !installed?.length)) return false;
    const previous = request.current;
    if (!force && previous?.versions === versions && Date.now() < previous.nextCheck) return false;
    const current = { versions, nextCheck: Date.now() + checkInterval };
    request.current = current;
    setLoading(true);
    setError("");
    try {
      const url = await commands.pluginRegistry();
      if (current !== request.current) return false;
      setRegistry(url);
      const result = await commands.fetchPluginCatalog();
      if (current !== request.current) return false;
      cacheCatalogIcons(result.plugins);
      setCatalog({ entries: result.plugins, versions: new Map(modules.map(item => [item.id, item.version])) });
      return true;
    } catch (reason) {
      if (current === request.current) {
        setError(errorMessage(reason));
        current.nextCheck = 0;
      }
      return false;
    } finally {
      if (current === request.current) setLoading(false);
    }
  }

  async function saveRegistry(url: string) {
    setLoading(true);
    try {
      await commands.setPluginRegistry(url);
    } catch (reason) {
      setError(errorMessage(reason));
      setLoading(false);
      return false;
    }
    cacheCatalogIcons([]);
    setCatalog(undefined);
    await refresh(true);
    return true;
  }

  // Settings is preloaded and hidden at startup. Check only while it is in use.
  const checkIfFocused = useEffectEvent(() => {
    if (!document.hidden && document.hasFocus()) void refresh();
  });
  useEffect(() => { checkIfFocused(); }, [versions, downloading, browsing]);
  useEffect(() => {
    if (loading || (!catalog && !error)) return;
    const timer = window.setTimeout(() => checkIfFocused(), checkInterval);
    return () => window.clearTimeout(timer);
  }, [catalog, loading, error]);
  useEffect(() => {
    const check = () => checkIfFocused();
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      request.current = null;
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  return { entries: catalog?.entries, registry, updates, error, loading, refresh, saveRegistry };
}
