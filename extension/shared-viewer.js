const tabs = document.getElementById("tabs");
const documents = document.getElementById("documents");
const browserApi = window.electronEditor?.chrome || window.chrome;
const library = document.getElementById("library");
const openedFiles = document.getElementById("opened-files");
const editedFiles = document.getElementById("edited-files");
const documentsByUrl = new Map();
let activeDocument = null;
let nextId = 1;
let editedHistory = [];
const HISTORY_KEY = "shared-pdf-edited-files";

function fileName(fileUrl, displayName = "") {
  if (displayName) return displayName;
  try {
    return decodeURIComponent(new URL(fileUrl).pathname.split("/").pop()) || "PDF document";
  } catch {
    return "PDF document";
  }
}

function viewerUrl(fileUrl, displayName = "") {
  const url = new URL(browserApi.runtime.getURL("pdfjs/web/viewer.html"));
  url.searchParams.set("localFile", fileUrl);
  if (displayName) url.searchParams.set("fileName", displayName);
  url.searchParams.set("sharedWindow", "1");
  return url.href;
}

function renderLibrary() {
  openedFiles.replaceChildren(...[...documentsByUrl.values()].map(documentRecord => {
    const item = document.createElement("li");
    item.textContent = documentRecord.title;
    item.title = documentRecord.fileUrl;
    return item;
  }));
  document.getElementById("opened-empty").hidden = documentsByUrl.size > 0;
  editedFiles.replaceChildren(...editedHistory.map(file => {
    const item = document.createElement("li");
    item.textContent = file.name;
    item.title = file.url;
    return item;
  }));
  document.getElementById("edited-empty").hidden = editedHistory.length > 0;
}

function setLibraryActive(active) {
  library.hidden = !active;
  libraryTab.classList.toggle("active", active);
  libraryButton.setAttribute("aria-selected", String(active));
  if (active) {
    for (const current of documentsByUrl.values()) current.frame.hidden = true;
    activeDocument = null;
    document.title = "PDF Library";
    renderLibrary();
  }
}

function activate(documentRecord) {
  setLibraryActive(false);
  for (const current of documentsByUrl.values()) {
    const active = current === documentRecord;
    current.tab.classList.toggle("active", active);
    current.button.setAttribute("aria-selected", String(active));
    current.frame.hidden = !active;
  }
  activeDocument = documentRecord;
  document.title = documentRecord.title;
}

function close(documentRecord) {
  if (documentRecord.objectUrl) URL.revokeObjectURL(documentRecord.fileUrl);
  documentsByUrl.delete(documentRecord.fileUrl);
  documentRecord.tab.remove();
  documentRecord.frame.remove();
  if (documentsByUrl.size === 0) {
    setLibraryActive(true);
    renderLibrary();
    return;
  }
  if (activeDocument === documentRecord) activate([...documentsByUrl.values()].at(-1));
  renderLibrary();
}

function addDocument(fileUrl, displayName = "", objectUrl = false) {
  const existing = documentsByUrl.get(fileUrl);
  if (existing) {
    activate(existing);
    return { added: false };
  }

  const id = `shared-pdf-${nextId++}`;
  const title = fileName(fileUrl, displayName);
  const tab = document.createElement("div");
  tab.className = "pdf-tab";
  tab.setAttribute("role", "presentation");
  const button = document.createElement("button");
  button.className = "pdf-tab-select";
  button.id = id;
  button.type = "button";
  button.textContent = title;
  button.title = title;
  button.setAttribute("role", "tab");
  const closeButton = document.createElement("button");
  closeButton.className = "pdf-tab-close";
  closeButton.type = "button";
  closeButton.textContent = "\u00d7";
  closeButton.title = `Close ${title}`;
  closeButton.setAttribute("aria-label", `Close ${title}`);
  tab.append(button, closeButton);
  tabs.append(tab);

  const frame = document.createElement("iframe");
  frame.className = "document-frame";
  frame.title = title;
  frame.src = viewerUrl(fileUrl, displayName);
  frame.setAttribute("aria-labelledby", id);
  frame.hidden = true;
  documents.append(frame);

  const documentRecord = { fileUrl, title, tab, button, frame, objectUrl };
  button.addEventListener("click", () => activate(documentRecord));
  closeButton.addEventListener("click", () => {
    const viewerCloseButton = frame.contentDocument?.getElementById("localClose");
    if (viewerCloseButton) {
      viewerCloseButton.click();
    } else {
      close(documentRecord);
    }
  });
  documentsByUrl.set(fileUrl, documentRecord);
  renderLibrary();
  activate(documentRecord);
  return { added: true };
}

window.addEventListener("message", event => {
  if (!window.electronEditor?.isDesktop &&
      event.origin !== browserApi.runtime.getURL("").replace(/\/$/, "")) return;
  if (event.data?.type !== "close-shared-pdf") return;
  const documentRecord = [...documentsByUrl.values()]
    .find(item => item.frame.contentWindow === event.source);
  if (!documentRecord) return;
  close(documentRecord);
});

browserApi.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes[HISTORY_KEY]) return;
  editedHistory = changes[HISTORY_KEY].newValue || [];
  renderLibrary();
});

browserApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "add-shared-pdf" || !sender.id) return;
  try {
    const result = addDocument(message.fileUrl);
    sendResponse({ ok: true, ...result });
  } catch (error) {
    sendResponse({ error: error.message });
  }
});

const libraryTab = document.createElement("div");
libraryTab.className = "pdf-tab library-tab";
libraryTab.setAttribute("role", "presentation");
const libraryButton = document.createElement("button");
libraryButton.className = "pdf-tab-select";
libraryButton.id = "library-tab";
libraryButton.type = "button";
libraryButton.textContent = "Library";
libraryButton.setAttribute("role", "tab");
libraryButton.setAttribute("aria-controls", "library");
libraryButton.addEventListener("click", () => setLibraryActive(true));
libraryTab.append(libraryButton);
tabs.prepend(libraryTab);

const fileInput = document.getElementById("pdf-file");
document.getElementById("open-pdf").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  const objectUrl = URL.createObjectURL(file);
  addDocument(objectUrl, file.name, true);
});

(async () => {
  editedHistory = (await browserApi.storage.local.get(HISTORY_KEY))[HISTORY_KEY] || [];
  const initialFile = new URL(location.href).searchParams.get("localFile");
  if (initialFile) addDocument(initialFile);
  else setLibraryActive(true);
  renderLibrary();
})();
