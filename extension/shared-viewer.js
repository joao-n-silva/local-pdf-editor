const tabs = document.getElementById("tabs");
const documents = document.getElementById("documents");
const browserApi = window.electronEditor?.chrome || window.chrome;
const library = document.getElementById("library");
const openedFiles = document.getElementById("opened-files");
const openedHistory = document.getElementById("opened-history");
const documentsByUrl = new Map();
let activeDocument = null;
let nextId = 1;
let openHistory = [];
const HISTORY_KEY = "shared-pdf-opened-files";
let dragDepth = 0;
const sortState = {
  opened: { key: "openedAt", direction: "desc" },
  history: { key: "openedAt", direction: "desc" }
};

function fileName(fileUrl, displayName = "") {
  if (displayName) return displayName;
  try {
    return decodeURIComponent(new URL(fileUrl).pathname.split("/").pop()) || "PDF document";
  } catch {
    return "PDF document";
  }
}

function filePath(fileUrl, fullPath = "") {
  if (fullPath) return fullPath;
  try {
    const url = new URL(fileUrl);
    return url.protocol === "file:" ? decodeURIComponent(url.pathname) : "";
  } catch {
    return "";
  }
}

function directoryPath(fullPath) {
  if (!fullPath) return "Path unavailable";
  const normalized = fullPath.replaceAll("\\", "/");
  const separator = normalized.lastIndexOf("/");
  return separator <= 0 ? "/" : normalized.slice(0, separator);
}

function formatOpenedAt(timestamp) {
  if (!timestamp) return "Unknown";
  const date = new Date(timestamp);
  const pad = value => String(value).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function sortedRows(rows, tableName) {
  const state = sortState[tableName];
  return [...rows].sort((a, b) => {
    const left = state.key === "openedAt" ? Number(a.openedAt || 0) : a[state.key] || "";
    const right = state.key === "openedAt" ? Number(b.openedAt || 0) : b[state.key] || "";
    const result = typeof left === "number"
      ? left - right
      : left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
    return state.direction === "asc" ? result : -result;
  });
}

function fileRow(record, showOpenAction = false, showOpenedAt = true) {
  const row = document.createElement("tr");
  const nameCell = document.createElement("td");
  const pathCell = document.createElement("td");
  const dateCell = document.createElement("td");
  nameCell.textContent = record.name;
  pathCell.textContent = directoryPath(record.path);
  dateCell.textContent = formatOpenedAt(record.openedAt);
  row.append(nameCell, pathCell);
  if (showOpenedAt) row.append(dateCell);
  if (showOpenAction) {
    const actionCell = document.createElement("td");
    const currentlyOpen = [...documentsByUrl.values()]
      .some(documentRecord => documentRecord.filePath === record.path);
    if (!currentlyOpen && record.path) {
      const openButton = document.createElement("button");
      openButton.className = "open-history-file";
      openButton.type = "button";
      openButton.textContent = "Open";
      openButton.addEventListener("click", async () => {
        try {
          await window.electronEditor.openPath(record.path);
        } catch (error) {
          openButton.textContent = "Unavailable";
          openButton.disabled = true;
          openButton.title = error.message;
          console.error("Could not reopen PDF:", error);
        }
      });
      actionCell.append(openButton);
    }
    row.append(actionCell);
  }
  return row;
}

function viewerUrl(fileUrl, displayName = "") {
  const url = new URL(browserApi.runtime.getURL("pdfjs/web/viewer.html"));
  url.searchParams.set("localFile", fileUrl);
  if (displayName) url.searchParams.set("fileName", displayName);
  url.searchParams.set("sharedWindow", "1");
  return url.href;
}

function renderLibrary() {
  const openRecords = [...documentsByUrl.values()].map(record => {
    const historyEntry = openHistory.find(file => file.path === record.filePath);
    return {
      name: record.title,
      path: record.filePath,
      openedAt: historyEntry?.openedAt || Date.now()
    };
  });
  openedFiles.replaceChildren(...sortedRows(openRecords, "opened")
    .map(record => fileRow(record, false, false)));
  document.getElementById("opened-empty").hidden = documentsByUrl.size > 0;
  openedHistory.replaceChildren(...sortedRows(openHistory, "history")
    .map(file => fileRow(file, true)));
  document.getElementById("history-empty").hidden = openHistory.length > 0;
  for (const button of document.querySelectorAll("[data-sort-table]")) {
    const state = sortState[button.dataset.sortTable];
    button.dataset.direction = state.key === button.dataset.sortKey ? state.direction : "";
  }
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

function addDocument(fileUrl, displayName = "", objectUrl = false, fullPath = "") {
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

  const documentRecord = {
    fileUrl,
    filePath: filePath(fileUrl, fullPath),
    title,
    tab,
    button,
    frame,
    objectUrl
  };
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
  recordOpenedDocument(documentRecord);
  renderLibrary();
  activate(documentRecord);
  return { added: true };
}

function recordOpenedDocument(documentRecord) {
  browserApi.runtime.sendMessage({
    type: "record-shared-pdf-open",
    fileUrl: documentRecord.fileUrl,
    fileName: documentRecord.title,
    filePath: documentRecord.filePath
  }).catch(error => console.error("Could not update opened-file history:", error));
}

window.addEventListener("message", event => {
  if (!window.electronEditor?.isDesktop &&
      event.origin !== browserApi.runtime.getURL("").replace(/\/$/, "")) return;
  if (event.data?.type === "add-shared-pdf-drop") {
    if (event.data.fileUrl && event.data.fileName) {
      addDocument(event.data.fileUrl, event.data.fileName, true, event.data.filePath);
    }
    return;
  }
  if (event.data?.type !== "close-shared-pdf") return;
  const documentRecord = [...documentsByUrl.values()]
    .find(item => item.frame.contentWindow === event.source);
  if (!documentRecord) return;
  close(documentRecord);
});

browserApi.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes[HISTORY_KEY]) return;
  openHistory = changes[HISTORY_KEY].newValue || [];
  renderLibrary();
});

browserApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "add-shared-pdf" ||
      (!sender.id && !window.electronEditor?.isDesktop)) return;
  try {
    const result = addDocument(message.fileUrl, message.fileName, false, message.filePath);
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

for (const button of document.querySelectorAll("[data-sort-table]")) {
  button.addEventListener("click", () => {
    const tableName = button.dataset.sortTable;
    const key = button.dataset.sortKey;
    if (sortState[tableName].key === key) {
      sortState[tableName].direction =
        sortState[tableName].direction === "asc" ? "desc" : "asc";
    } else {
      sortState[tableName] = { key, direction: "asc" };
    }
    renderLibrary();
  });
}

document.getElementById("clear-history").addEventListener("click", async () => {
  if (!window.electronEditor?.isDesktop) {
    await browserApi.storage.local.set({ [HISTORY_KEY]: [] });
    openHistory = [];
    renderLibrary();
    return;
  }
  await window.electronEditor.clearOpenedFiles();
});

const fileInput = document.getElementById("pdf-file");
document.getElementById("open-pdf").addEventListener("click", async () => {
  if (window.electronEditor?.isDesktop) {
    await window.electronEditor.openFiles();
  } else {
    fileInput.click();
  }
});
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  const objectUrl = URL.createObjectURL(file);
  addDocument(objectUrl, file.name, true);
});

function droppedPdfFiles(event) {
  return [...(event.dataTransfer?.files || [])]
    .filter(file => file.name?.toLowerCase().endsWith(".pdf"));
}

function isFileDrag(event) {
  return event.dataTransfer?.types?.includes("Files") ||
    droppedPdfFiles(event).length > 0;
}

function openDroppedFiles(event) {
  if (window.electronEditor?.isDesktop) return;
  const files = droppedPdfFiles(event);
  if (!files.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  for (const file of files) {
    addDocument(URL.createObjectURL(file), file.name, true);
  }
}

if (window.electronEditor?.isDesktop) {
  window.addEventListener("dragenter", event => {
    if (!isFileDrag(event)) return;
    dragDepth++;
    document.body.classList.add("dragging-file");
    event.preventDefault();
  }, true);
  window.addEventListener("dragover", event => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  }, true);
  window.addEventListener("dragleave", event => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove("dragging-file");
  }, true);
  window.addEventListener("drop", event => {
    dragDepth = 0;
    document.body.classList.remove("dragging-file");
    openDroppedFiles(event);
  }, true);
  window.addEventListener("dragend", () => {
    dragDepth = 0;
    document.body.classList.remove("dragging-file");
  }, true);
}

(async () => {
  openHistory = (await browserApi.storage.local.get(HISTORY_KEY))[HISTORY_KEY] || [];
  const version = window.electronEditor?.isDesktop
    ? await window.electronEditor.appVersion()
    : browserApi.runtime.getManifest?.().version || "";
  document.getElementById("library-version").textContent =
    version ? `Version ${version}` : "";
  const initialFile = new URL(location.href).searchParams.get("localFile");
  if (initialFile) addDocument(initialFile);
  else setLibraryActive(true);
  renderLibrary();
})();
