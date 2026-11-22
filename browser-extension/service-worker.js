const NATIVE_HOST = "com.ruxex.browser";
const RETRY_ALARM = "ruxex-native-host-retry";
let nativePort;
let connectionState = "disconnected";

chrome.runtime.onInstalled.addListener(() => {
  void connectNative();
});
chrome.runtime.onStartup.addListener(() => {
  void connectNative();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RETRY_ALARM) void connectNative();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message.type !== "string") return;
  if (message.type === "get-browser-state") {
    void getBrowserState().then(sendResponse);
    return true;
  }
  if (message.type === "connect-this-tab") {
    void connectThisTab(message.tabId, message.url).then(sendResponse);
    return true;
  }
  if (message.type === "disconnect-tab") {
    void chrome.storage.session.remove(["selectedTabId", "selectedOrigin"]).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }
});

async function getBrowserState() {
  const stored = await chrome.storage.session.get(["selectedTabId", "selectedOrigin"]);
  let tab = null;
  if (Number.isInteger(stored.selectedTabId)) {
    try {
      tab = await chrome.tabs.get(stored.selectedTabId);
    } catch {
      await chrome.storage.session.remove(["selectedTabId", "selectedOrigin"]);
    }
  }
  const allSitesAllowed = await chrome.permissions.contains({
    origins: ["http://*/*", "https://*/*"],
  });
  return {
    connectionState,
    selectedTabId: tab?.id ?? null,
    selectedUrl: tab?.url ? safeUrl(tab.url) : null,
    selectedTitle: tab?.title ?? null,
    allSitesAllowed,
  };
}

async function connectThisTab(tabId, rawUrl) {
  const parsed = parseHttpUrl(rawUrl);
  if (!Number.isInteger(tabId) || !parsed) {
    return { ok: false, error: "Choose an open HTTP or HTTPS tab." };
  }
  await chrome.storage.session.set({
    selectedTabId: tabId,
    selectedOrigin: parsed.origin,
  });
  await connectNative();
  return { ok: true };
}

async function connectNative() {
  if (nativePort) return;
  connectionState = "connecting";
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST);
    nativePort = port;
    port.onMessage.addListener((message) => {
      void handleNativeCall(port, message);
    });
    port.onDisconnect.addListener(() => {
      if (nativePort === port) nativePort = undefined;
      connectionState = "disconnected";
      void chrome.alarms.create(RETRY_ALARM, { periodInMinutes: 0.5 });
    });
    connectionState = "connected";
    await chrome.alarms.clear(RETRY_ALARM);
  } catch {
    nativePort = undefined;
    connectionState = "disconnected";
    await chrome.alarms.create(RETRY_ALARM, { periodInMinutes: 0.5 });
  }
}

async function handleNativeCall(port, message) {
  if (!message || message.kind !== "call" || typeof message.requestId !== "string") return;
  let payload;
  try {
    payload = await executeBrowserTool(message.tool, message.arguments);
  } catch (error) {
    payload = { success: false, error: error instanceof Error ? error.message : "Browser action failed." };
  }
  try {
    port.postMessage({ kind: "result", requestId: message.requestId, payload });
  } catch {
    if (nativePort === port) nativePort = undefined;
    connectionState = "disconnected";
  }
}

async function executeBrowserTool(tool, args = {}) {
  const state = await chrome.storage.session.get(["selectedTabId", "selectedOrigin"]);
  const tabId = state.selectedTabId;
  if (!Number.isInteger(tabId) || typeof state.selectedOrigin !== "string") {
    throw new Error("Connect a Chrome tab from the extension first.");
  }
  const tab = await chrome.tabs.get(tabId);
  const tabUrl = parseHttpUrl(tab.url);
  if (!tabUrl || !(await hasOriginAccess(tabUrl.origin, state.selectedOrigin))) {
    throw new Error("Ruxex does not have permission for this page. Allow HTTP(S) site access in the extension.");
  }

  switch (tool) {
    case "get_state":
      return { success: true, tabId, url: safeUrl(tab.url), title: tab.title ?? "", status: tab.status ?? "unknown" };
    case "snapshot":
      return { success: true, result: await sendPageOperation(tabId, "snapshot", {}) };
    case "navigate":
      return await navigate(tabId, requireString(args.url, "url"), state.selectedOrigin);
    case "click":
      return await sendPageOperation(tabId, "click", { ref: requireString(args.ref, "ref") });
    case "fill":
      return await sendPageOperation(tabId, "fill", {
        ref: requireString(args.ref, "ref"),
        value: requireString(args.value, "value"),
      });
    case "press":
      return await sendPageOperation(tabId, "press", {
        ref: requireString(args.ref, "ref"),
        key: requireString(args.key, "key"),
      });
    case "scroll":
      return await sendPageOperation(tabId, "scroll", {
        direction: args.direction,
        amount: args.amount,
      });
    case "screenshot":
      return await captureTab(tabId, tab.windowId);
    default:
      throw new Error("Unsupported BrowserUse operation.");
  }
}

async function sendPageOperation(tabId, operation, args) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  const response = await chrome.tabs.sendMessage(tabId, { type: "ruxex-browser-operation", operation, args });
  if (!response || response.success !== true) {
    throw new Error(response?.error ?? "The page did not complete the requested operation.");
  }
  return response.result;
}

async function navigate(tabId, rawUrl, currentOrigin) {
  const target = parseHttpUrl(rawUrl);
  if (!target) throw new Error("Navigation supports HTTP and HTTPS URLs only.");
  if (!(await hasOriginAccess(target.origin, currentOrigin))) {
    throw new Error("Allow HTTP(S) site access in the extension before navigating to this site.");
  }
  await chrome.tabs.update(tabId, { url: target.href });
  await waitForTabComplete(tabId);
  const tab = await chrome.tabs.get(tabId);
  return { success: true, url: safeUrl(tab.url), title: tab.title ?? "" };
}

async function waitForTabComplete(tabId) {
  if ((await chrome.tabs.get(tabId)).status === "complete") return;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Page navigation timed out."));
    }, 30000);
    function onUpdated(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function captureTab(tabId, windowId) {
  const activeTabs = await chrome.tabs.query({ active: true, windowId });
  if (activeTabs[0]?.id !== tabId) {
    throw new Error("Bring the connected tab to the front before requesting a screenshot.");
  }
  const imageUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 55 });
  if (imageUrl.length > 50 * 1024 * 1024) {
    throw new Error("The screenshot is too large to send to Ruxex.");
  }
  return { success: true, imageUrl };
}

async function hasOriginAccess(origin, selectedOrigin) {
  if (origin === selectedOrigin) return true;
  return chrome.permissions.contains({ origins: [origin + "/*"] });
}

function parseHttpUrl(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function safeUrl(rawUrl) {
  const url = parseHttpUrl(rawUrl);
  return url ? url.origin + url.pathname : "";
}

function requireString(value, name) {
  if (typeof value !== "string" || value.length > 8000) {
    throw new Error("The " + name + " argument is missing or too long.");
  }
  return value;
}

\n