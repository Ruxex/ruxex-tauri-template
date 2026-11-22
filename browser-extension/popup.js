const connection = document.querySelector("#connection");
const tabTitle = document.querySelector("#tab-title");
const tabUrl = document.querySelector("#tab-url");
const connectButton = document.querySelector("#connect-tab");
const disconnectButton = document.querySelector("#disconnect-tab");
const accessButton = document.querySelector("#site-access");
const message = document.querySelector("#message");
const allSiteOrigins = ["http://*/*", "https://*/*"];

connectButton.addEventListener("click", async () => {
  setBusy(true);
  message.textContent = "";
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const result = await chrome.runtime.sendMessage({
      type: "connect-this-tab",
      tabId: tab?.id,
      url: tab?.url,
    });
    if (!result?.ok) throw new Error(result?.error ?? "Could not connect this tab.");
    await refresh();
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : "Could not connect this tab.";
  } finally {
    setBusy(false);
  }
});

disconnectButton.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "disconnect-tab" });
  await refresh();
});

accessButton.addEventListener("click", async () => {
  setBusy(true);
  message.textContent = "";
  try {
    const state = await chrome.runtime.sendMessage({ type: "get-browser-state" });
    if (state.allSitesAllowed) {
      const removed = await chrome.permissions.remove({ origins: allSiteOrigins });
      if (!removed) throw new Error("Chrome did not remove site access.");
    } else {
      const granted = await chrome.permissions.request({ origins: allSiteOrigins });
      if (!granted) throw new Error("Site access was not granted.");
    }
    await refresh();
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : "Could not update site access.";
  } finally {
    setBusy(false);
  }
});

async function refresh() {
  try {
    const state = await chrome.runtime.sendMessage({ type: "get-browser-state" });
    connection.textContent = state.connectionState === "connected"
      ? "Ruxex Desktop connected"
      : "Ruxex Desktop not connected";
    tabTitle.textContent = state.selectedTitle || "No tab selected";
    tabUrl.textContent = state.selectedUrl || "";
    connectButton.textContent = state.selectedTabId === null ? "Use this tab" : "Connect this tab";
    disconnectButton.hidden = state.selectedTabId === null;
    accessButton.textContent = state.allSitesAllowed ? "Revoke all-sites access" : "Allow all sites";
  } catch {
    connection.textContent = "Ruxex Desktop not connected";
    message.textContent = "Start Ruxex Desktop, then open this panel again.";
  }
}

function setBusy(busy) {
  connectButton.disabled = busy;
  disconnectButton.disabled = busy;
  accessButton.disabled = busy;
}

void refresh();

\n