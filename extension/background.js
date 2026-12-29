const VIEWER_URL = chrome.runtime.getURL("pdfjs/web/viewer.html");
const SHARED_VIEWER_URL = chrome.runtime.getURL("shared-viewer.html");
const CHOOSER_URL = chrome.runtime.getURL("open-destination.html");
const REQUEST_PREFIX = "pdf-open-request:";
const SHARED_WINDOW_KEY = "shared-pdf-window";
const EDITED_FILES_KEY = "shared-pdf-edited-files";
let pdfOpenQueue = Promise.resolve();

function viewerUrl(fileUrl) {
  const target = new URL(VIEWER_URL);
  target.searchParams.set("localFile", fileUrl);
  return target.href;
}

function isChooser(sender) {
  return sender.url?.startsWith(`${CHOOSER_URL}?`);
}

async function recordEditedFile(fileUrl, displayName = "") {
  let name = displayName || "PDF document";
  try {
    if (!displayName) name = decodeURIComponent(new URL(fileUrl).pathname.split("/").pop()) || name;
  } catch {
    // The history entry can still retain the original URL.
  }
  let history = (await chrome.storage.local.get(EDITED_FILES_KEY))[EDITED_FILES_KEY] || [];
  history = history.filter(file => file.url !== fileUrl);
  history.unshift({ url: fileUrl, name, editedAt: Date.now() });
  await chrome.storage.local.set({ [EDITED_FILES_KEY]: history.slice(0, 50) });
}

async function getSharedWindow() {
  const value = (await chrome.storage.session.get(SHARED_WINDOW_KEY))[SHARED_WINDOW_KEY];
  if (value?.windowId == null || value.tabId == null) return null;
  try {
    await chrome.windows.get(value.windowId);
    await chrome.tabs.get(value.tabId);
    return value;
  } catch {
    await chrome.storage.session.remove(SHARED_WINDOW_KEY);
    return null;
  }
}

async function openPdf(request, destination) {
  if (destination === "same-window") {
    const target = viewerUrl(request.fileUrl);
    await chrome.tabs.update(request.tabId, { url: target, active: true });
    return;
  }

  if (destination === "new-window") {
    const target = viewerUrl(request.fileUrl);
    await chrome.tabs.update(request.tabId, { url: target, active: true });
    await chrome.windows.create({ tabId: request.tabId, type: "popup", state: "maximized" });
    return;
  }

  if (destination !== "shared-window") {
    throw new Error("Unknown PDF window destination.");
  }

  const sharedWindow = await getSharedWindow();
  if (sharedWindow == null) {
    const target = new URL(SHARED_VIEWER_URL);
    target.searchParams.set("localFile", request.fileUrl);
    await chrome.tabs.update(request.tabId, { url: target.href, active: true });
    const window = await chrome.windows.create({
      tabId: request.tabId,
      type: "popup",
      state: "maximized",
      focused: true
    });
    await chrome.storage.session.set({
      [SHARED_WINDOW_KEY]: { windowId: window.id, tabId: request.tabId }
    });
    return;
  }

  const response = await chrome.tabs.sendMessage(sharedWindow.tabId, {
    type: "add-shared-pdf",
    fileUrl: request.fileUrl
  });
  if (response?.error) throw new Error(response.error);
  await chrome.windows.update(sharedWindow.windowId, { focused: true });
  await chrome.tabs.remove(request.tabId);
}

chrome.webNavigation.onBeforeNavigate.addListener(async ({ tabId, frameId, url }) => {
  if (frameId !== 0) return;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "file:" || !parsed.pathname.toLowerCase().endsWith(".pdf")) return;

  const token = crypto.randomUUID();
  const key = `${REQUEST_PREFIX}${token}`;
  await chrome.storage.session.set({ [key]: { tabId, fileUrl: url } });
  const chooserUrl = new URL(CHOOSER_URL);
  chooserUrl.searchParams.set("request", token);
  try {
    const chooserWindow = await chrome.windows.create({
      url: chooserUrl.href,
      type: "popup",
      width: 460,
      height: 320,
      focused: true
    });
    await chrome.storage.session.set({
      [key]: { tabId, fileUrl: url, chooserWindowId: chooserWindow.id }
    });
  } catch (error) {
    await chrome.storage.session.remove(key);
    console.error("Could not ask where to open the PDF:", error);
  }
}, { url: [{ schemes: ["file"] }] });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "record-shared-pdf-edit" &&
      sender.url?.startsWith(VIEWER_URL)) {
    recordEditedFile(message.fileUrl, message.fileName)
      .then(() => sendResponse({ ok: true }))
      .catch(error => {
        console.error("Could not record the edited PDF:", error);
        sendResponse({ error: error.message });
      });
    return true;
  }
  if (!isChooser(sender) || !message?.token) return;
  const key = `${REQUEST_PREFIX}${message.token}`;
  (async () => {
    if (message.type === "get-pdf-open-request") {
      const request = (await chrome.storage.session.get(key))[key];
      if (!request) throw new Error("This PDF open request is no longer available.");
      sendResponse({ fileUrl: request.fileUrl });
      return;
    }
    if (message.type === "cancel-pdf-open") {
      await chrome.storage.session.remove(key);
      sendResponse({ ok: true });
      return;
    }
    if (message.type !== "open-pdf") throw new Error("Unknown PDF open request.");
    const operation = pdfOpenQueue.then(async () => {
      const request = (await chrome.storage.session.get(key))[key];
      if (!request) throw new Error("This PDF open request is no longer available.");
      await openPdf(request, message.destination);
      await chrome.storage.session.remove(key);
    });
    pdfOpenQueue = operation.catch(() => {});
    await operation;
    sendResponse({ ok: true });
  })().catch(error => {
    console.error(`Could not open the PDF in ${message.destination || "the requested destination"}:`, error);
    sendResponse({ error: error.message });
  });
  return true;
});

chrome.windows.onRemoved.addListener(async windowId => {
  const session = await chrome.storage.session.get(null);
  if (session[SHARED_WINDOW_KEY]?.windowId === windowId) {
    await chrome.storage.session.remove(SHARED_WINDOW_KEY);
  }
  const expiredRequests = Object.entries(session)
    .filter(([key, request]) => key.startsWith(REQUEST_PREFIX) && request?.chooserWindowId === windowId)
    .map(([key]) => key);
  if (expiredRequests.length) await chrome.storage.session.remove(expiredRequests);
});
