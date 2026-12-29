const { contextBridge, ipcRenderer } = require("electron");

const runtimeListeners = [];
const storageListeners = [];
const boundsListeners = [];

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
      if (message?.type === "record-shared-pdf-edit") {
        await ipcRenderer.invoke("record-edited-file", message.fileUrl, message.fileName);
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
        const values = await ipcRenderer.invoke("get-edited-files");
        if (key === null) return values;
        return key in values ? { [key]: values[key] } : {};
      },
      set: async values => {
        const key = "shared-pdf-edited-files";
        if (key in values) await ipcRenderer.invoke("set-edited-files", values[key]);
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
  chrome: chromeApi
});
