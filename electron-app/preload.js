const { contextBridge, ipcRenderer, webUtils } = require("electron");

const runtimeListeners = [];
const storageListeners = [];
const boundsListeners = [];

document.addEventListener("dragover", event => {
  const files = [...(event.dataTransfer?.files || [])]
    .filter(file => file.name?.toLowerCase().endsWith(".pdf"));
  if (!files.length && !event.dataTransfer?.types?.includes("Files")) return;
  event.dataTransfer.dropEffect = "copy";
  event.preventDefault();
}, true);

document.addEventListener("drop", event => {
  const files = [...(event.dataTransfer?.files || [])]
    .filter(file => file.name?.toLowerCase().endsWith(".pdf"));
  if (!files.length) return;
  const paths = [];
  const unreadFiles = [];
  for (const file of files) {
    try {
      const filePath = webUtils.getPathForFile(file);
      if (filePath) paths.push(filePath);
      else unreadFiles.push(file);
    } catch (error) {
      console.error(`Could not resolve dropped file ${file.name}:`, error);
      unreadFiles.push(file);
    }
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  if (paths.length) ipcRenderer.send("native-pdf-drop", paths);
  for (const file of unreadFiles) {
    file.arrayBuffer()
      .then(buffer => ipcRenderer.invoke("native-pdf-drop-buffer", file.name, buffer))
      .catch(error => console.error(`Could not read dropped file ${file.name}:`, error));
  }
}, true);

ipcRenderer.on("chrome-runtime-message", (_event, message) => {
  for (const listener of runtimeListeners) listener(message, {}, () => {});
});
ipcRenderer.on("chrome-storage-changed", (_event, changes) => {
  for (const listener of storageListeners) listener(changes, "local");
});
ipcRenderer.on("chrome-window-bounds-changed", (_event, info) => {
  for (const listener of boundsListeners) listener(info);
});

const chromeApi = {
  runtime: {
    getURL: relativePath => ipcRenderer.sendSync("get-extension-url-sync", relativePath || ""),
    sendMessage: async message => {
      if (message?.type === "record-shared-pdf-open") {
        await ipcRenderer.invoke("record-opened-file", message.fileUrl, message.fileName, message.filePath);
        return { ok: true };
      }
      return { ok: true };
    },
    onMessage: {
      addListener: listener => runtimeListeners.push(listener)
    }
  },
  storage: {
    local: {
      get: async key => {
        const values = await ipcRenderer.invoke("get-opened-files");
        if (key === null) return values;
        return key in values ? { [key]: values[key] } : {};
      },
      set: async values => {
        const key = "shared-pdf-opened-files";
        if (key in values) await ipcRenderer.invoke("set-opened-files", values[key]);
      }
    },
    onChanged: {
      addListener: listener => storageListeners.push(listener)
    }
  },
  tabs: {
    getCurrent: async () => ({ id: 1, windowId: 1 }),
    remove: async () => ipcRenderer.invoke("close-document")
  },
  windows: {
    getCurrent: () => ipcRenderer.invoke("get-window-state"),
    update: (_id, update) => ipcRenderer.invoke("set-window-state", update),
    onBoundsChanged: {
      addListener: listener => boundsListeners.push(listener)
    }
  }
};

contextBridge.exposeInMainWorld("electronEditor", {
  isDesktop: true,
  appVersion: () => ipcRenderer.invoke("get-app-version"),
  chrome: chromeApi,
  openFiles: () => ipcRenderer.invoke("open-pdf-dialog"),
  openPath: filePath => ipcRenderer.invoke("open-pdf-path", filePath),
  clearOpenedFiles: () => ipcRenderer.invoke("clear-opened-files")
});
