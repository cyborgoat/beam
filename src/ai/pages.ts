import { t } from "../i18n.ts";
import { commands } from "../bindings";
import type { PageSnapshot } from "../../packages/ai-chat/src/agent";
import { ask } from "./Review";

// Only the embedded chat worker resolves link IDs to URLs.
export async function readPages(urls: string[], scope: string, signal: AbortSignal, follow = false) {
  if (!Array.isArray(urls) || urls.length > 5) throw Error("Invalid page request");
  return Promise.all(urls.map(async (url): Promise<PageSnapshot> => {
    const read = async (preview: boolean) => {
      signal.throwIfAborted();
      const id = crypto.randomUUID();
      const cancel = () => void commands.cancelPage(id).catch(() => {});
      signal.addEventListener("abort", cancel, { once: true });
      try {
        return await commands.readPage(id, scope, url, preview);
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    };
    const host = new URL(url).hostname;
    const result: PageSnapshot = { url, title: host, text: "", timestamp: Date.now() };
    try {
      if (follow) {
        const { model } = await read(true);
        const choice = await ask({
          title: t("Read this link with ") + model + "?",
          description: host,
          text: url + "\n\n" + t("Beam will request this page, share it with your model and save it in this chat."),
          confirm: t("Read page"), skip: true,
        }, signal);
        if (!choice.length) return { ...result, error: "Skipped" };
      }
      const page = await read(false);
      return { ...result, title: page.title || host, timestamp: Date.now(), text: page.text, links: page.links, truncated: page.truncated };
    } catch (error) {
      signal.throwIfAborted();
      return { ...result, error: typeof error === "string" ? error : "Could not read page" };
    }
  }));
}
