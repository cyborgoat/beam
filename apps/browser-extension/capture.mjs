// Injected into the isolated world of the approved document. No closures,
// forms, storage, cookies, network requests, iframes or page-world hooks.
export function capture(expected) {
  if (location.href !== expected || window !== window.top) return null;
  const root = document.querySelector("main, [role=main]") || document.querySelector("article") || document.body;
  if (!root) return null;
  // Menus often live outside the article. Keep exact targets local to Beam.
  const links = [];
  const seen = new Set();
  let budget = 16384;
  for (const a of document.querySelectorAll("a[href]")) {
    if (a.protocol !== "https:" || a.port || a.username || a.password || a.href === expected ||
        !a.getAttribute("href").trim() || a.href.length > 2048 || seen.has(a.href) ||
        a.closest("[hidden],[aria-hidden=true],[contenteditable],.ad,.ads,.advertisement") ||
        !a.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const label = (a.getAttribute("aria-label") || a.innerText || a.title).trim().slice(0, 100);
    if (!label || a.href.length + label.length > budget) continue;
    budget -= a.href.length + label.length;
    seen.add(a.href);
    links.push({ url: a.href, label });
    if (links.length === 40) break;
  }
  let text = "";
  function visit(node, depth) {
    if (text.length > 65536 || depth > 96) return;
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.textContent.slice(0, 65537).replace(/[ \t\r\n]+/g, " ");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE ||
        node.matches("script,style,noscript,template,svg,nav,footer,aside,iframe,button,textarea,select,[contenteditable],[role=textbox],[hidden],[aria-hidden=true],[role=banner],[role=navigation],.ads,.ad,.advertisement")) return;
    const css = getComputedStyle(node);
    if (css.display === "none" || css.visibility !== "visible" || css.opacity === "0") return;
    if (node.matches("input,[role=checkbox]")) {
      if (node.matches("input[type=checkbox],[role=checkbox]"))
        text += node.checked || node.getAttribute("aria-checked") === "true" ? "[x] " : "[ ] ";
      return;
    }
    const tag = node.localName;
    const block = node.matches("h1,h2,h3,h4,h5,h6,p,div,li,br,tr,pre,section,article");
    if (block) text += "\n";
    if (tag === "li") text += "- ";
    if (/^h[1-6]$/.test(tag)) text += "#".repeat(Number(tag[1])) + " ";
    if (tag === "pre") text += "~~~\n" + node.innerText.slice(0, 65537) + "\n~~~";
    else for (const child of node.childNodes) {
      visit(child, depth + 1);
      if (text.length > 65536) break;
    }
    if (tag === "a" && node.protocol === "https:" && !node.username && !node.password && node.href.length < 2048)
      text += " (" + node.origin + node.pathname + ")";
    if (tag === "td" || tag === "th") text += " | ";
    if (block) text += "\n";
  }
  visit(root, 0);
  const bytes = new TextEncoder().encode(text.replace(/\n\s*\n/g, "\n").trim());
  if ((!bytes.length && !links.length) || location.href !== expected) return null;
  return {
    links,
    title: document.title.slice(0, 200),
    text: new TextDecoder().decode(bytes.subarray(0, 65536), { stream: true }),
    truncated: bytes.length > 65536,
  };
}

export async function readTab(request, api) {
  const { url, document } = request;
  const target = new URL(url);
  const pattern = target.origin + "/*";
  if (target.protocol !== "https:" || target.port || target.username || target.password ||
      !await api.permissions.contains({ origins: [pattern] })) return null;
  const tabs = await api.tabs.query({ url: pattern });
  const matches = tabs.filter(t => !t.incognito && !t.discarded && t.url === url && !t.pendingUrl);
  if (!document) {
    const tab = matches.find(t => t.active) ?? matches[0];
    if (!tab) return null;
    const [meta] = await api.scripting.executeScript({
      target: { tabId: tab.id }, func: () => ({ title: window.document.title.slice(0, 200), url: location.href }),
    });
    if (!meta?.documentId || meta.result?.url !== url) return null;
    return { title: meta.result.title, document: tab.id + ":" + meta.documentId };
  }
  const [id, documentId] = document.split(":");
  const tab = matches.find(t => t.id === Number(id));
  if (!tab || !documentId) return null;
  const [page] = await api.scripting.executeScript({
    target: { tabId: tab.id, documentIds: [documentId] }, func: capture, args: [url],
  });
  return page?.documentId === documentId && page.frameId === 0 ? page.result : null;
}
