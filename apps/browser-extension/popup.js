const button = document.querySelector("button");
const info = document.getElementById("status");
chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (!tab?.url || !tab.url.startsWith("https://") || tab.incognito || new URL(tab.url).port) {
    info.textContent = "Open a standard HTTPS page in a regular window.";
    return;
  }
  const { hostname, origin } = new URL(tab.url);
  button.textContent = "Allow " + hostname;
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    try {
      const ok = await chrome.permissions.request({ origins: [origin + "/*"] });
      if (!ok) { info.textContent = "Site access was declined."; return; }
      if (!await chrome.runtime.sendMessage({ grant: origin })) throw Error();
      info.textContent = "Connected. Paste this page’s exact URL into Beam AI.";
      button.textContent = "Allowed";
    } catch {
      info.textContent = "Check Beam AI → Web Pages, open Beam and try again.";
    } finally { button.disabled = button.textContent === "Allowed"; }
  };
});
