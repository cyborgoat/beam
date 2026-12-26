import { t } from "../i18n.ts";
import { commands } from "../bindings";
import type { PageSnapshot } from "../../packages/ai-chat/src/agent";
import { ask } from "./Review";

// Only the embedded chat worker resolves link IDs to URLs.
export async function readPages(urls: string[], scope: string, signal: AbortSignal, follow = false) {
  if (!Array.isArray(urls) || urls.length > 5) throw Error("Invalid page request");
  return Promise.all(urls.map(async (url): Promise<PageSnapshot> => {
    const read = async (document: string | null, preview = false) => {
      signal.throwIfAborted();
      const id = crypto.randomUUID();
      const cancel = () => void commands.cancelPage(id).catch(() => {});
      signal.addEventListener("abort", cancel, { once: true });
      try {
        return await commands.readPage(id, scope, url, document, preview);
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    };
    const host = new URL(url).hostname;
    const result: PageSnapshot = { url, title: host, text: "", timestamp: Date.now(), source: "public" };
    try {
      let page = await read(null, follow);
      if (page.document) {
        result.source = "browser";
        const decision = await ask({
          title: t("Share this page with ") + page.model + "?",
          description: host + " · " + (page.title || t("Untitled page")),
          text: t("Beam will share visible text and link labels with your model and save the page and its links in this chat. ") +
            (follow ? t("Skip to continue without this page.") : t("Skip to send your message, including the URL, without this page’s text.")),
          confirm: t("Share page"), skip: true,
        }, signal);
        if (!decision.length) return { ...result, error: "Skipped" };
        page = await read(page.document);
      } else if (follow) {
        const choice = await ask({
          title: t("Read this link with ") + page.model + "?",
          description: host,
          text: url + "\n\n" + t("Beam will request this page, share it with your model and save it in this chat."),
          confirm: t("Read page"), skip: true,
        }, signal);
        if (!choice.length) return { ...result, error: "Skipped" };
        page = await read(null);
        if (page.document) return { ...result, error: "Browser access changed. Try again." };
      }
      return { ...result, title: page.title || host, timestamp: Date.now(), text: page.text, links: page.links, truncated: page.truncated };
    } catch (error) {
      signal.throwIfAborted();
      return { ...result, error: typeof error === "string" ? error : "Could not read page" };
    }
  }));
}
