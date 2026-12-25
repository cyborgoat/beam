import { readTab } from "./capture.mjs";

let port;
const pending = new Map();
async function connect() {
  const stored = await chrome.storage.local.get("client");
  if (port) return;
  const client = stored.client || crypto.randomUUID();
  const channel = chrome.runtime.connectNative("com.x21labs.beam_reader");
  port = channel;
  if (!stored.client) void chrome.storage.local.set({ client });
  channel.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    port = undefined;
    for (const finish of pending.values()) finish(false);
    pending.clear();
    chrome.alarms.create("reconnect", { delayInMinutes: 1 });
  });
  channel.onMessage.addListener(async request => {
    if (request.granted) {
      pending.get(request.granted)?.(request.ok);
      pending.delete(request.granted);
      return;
    }
    if (request.remove) {
      await chrome.permissions.remove({ origins: [request.remove + "/*"] });
      return;
    }
    const page = await readTab(request, chrome).catch(() => null);
    if (channel === port) channel.postMessage({ id: request.id, ...(page || { error: "unavailable" }) });
  });
  channel.postMessage({ client });
}
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === "reconnect") void connect(); });
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL("popup.html") || !message.grant) return false;
  void connect().then(async () => {
    const grant = message.grant;
    if (!port || !await chrome.permissions.contains({ origins: [grant + "/*"] })) return respond(false);
    pending.set(grant, respond);
    port.postMessage({ grant });
  }).catch(() => respond(false));
  return true;
});
