const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { pathToFileURL, fileURLToPath } = require("node:url");
const fs = require("node:fs/promises");
const {
  app,
  BrowserWindow,
  ipcMain,
  nativeImage,
  dialog
} = require("electron");

const EXTENSION_ROOT = app.isPackaged
  ? path.join(process.resourcesPath, "extension")
  : path.resolve(__dirname, "..", "extension");
const SHARED_VIEWER = path.join(EXTENSION_ROOT, "shared-viewer.html");
const HISTORY_KEY = "shared-pdf-opened-files";
const historyPath = path.join(app.getPath("userData"), "opened-files.json");
let mainWindow;
let pendingFiles = [];
let writeQueue = Promise.resolve();
let droppedFilesDirectory;

function appFileArguments(argv) {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .filter(value => value.toLowerCase().endsWith(".pdf") && !value.startsWith("--"))
    .map(value => pathToFileURL(path.resolve(value)).href);
}

async function readHistory() {
  try {
    const content = await fs.readFile(historyPath, "utf8");
    const data = JSON.parse(content);
    return Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeHistory(history) {
  await fs.mkdir(path.dirname(historyPath), { recursive: true });
  await fs.writeFile(historyPath, JSON.stringify({ [HISTORY_KEY]: history }, null, 2));
}

function enqueueHistoryUpdate(operation) {
  const update = writeQueue.then(operation);
  writeQueue = update.catch(() => {});
  return update;
}

function sendToRenderer(message) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (message.fileUrl) pendingFiles.push(message.fileUrl);
    return;
  }
  mainWindow.webContents.send("chrome-runtime-message", message);
}

function windowState() {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error("The application window is unavailable.");
  return {
    id: 1,
    state: mainWindow.isFullScreen()
      ? "fullscreen"
      : mainWindow.isMaximized() ? "maximized" : "normal"
  };
}

async function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
    return mainWindow;
  }

  const iconPath = path.join(__dirname, "build", "icon.png");
  const icon = nativeImage.createFromPath(iconPath);
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 700,
    minHeight: 500,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#e5e5e5",
    icon: icon.isEmpty() ? undefined : icon,
    title: "Local PDF Editor",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: true,
      sandbox: false,
      webSecurity: true
    }
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  for (const event of ["resize", "move", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "focus"]) {
    mainWindow.on(event, () => {
      if (!mainWindow?.isDestroyed()) {
        mainWindow.webContents.send("chrome-window-bounds-changed", windowState());
      }
    });
  }

  const firstFile = pendingFiles.shift();
  await mainWindow.loadFile(SHARED_VIEWER, {
    query: firstFile ? { localFile: firstFile } : undefined
  });
  while (pendingFiles.length) {
    sendToRenderer({ type: "add-shared-pdf", fileUrl: pendingFiles.shift() });
  }
  return mainWindow;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  pendingFiles.push(...appFileArguments(process.argv));
  app.on("second-instance", (_event, argv) => {
    const files = appFileArguments(argv);
    pendingFiles.push(...files);
    if (mainWindow && !mainWindow.isDestroyed()) {
      while (pendingFiles.length) {
        sendToRenderer({ type: "add-shared-pdf", fileUrl: pendingFiles.shift() });
      }
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else {
      createWindow().catch(console.error);
    }
  });

  app.whenReady().then(async () => {
    app.setName("Local PDF Editor");
    app.setDesktopName("local-pdf-editor.desktop");
    await fs.mkdir(app.getPath("userData"), { recursive: true });
    await createWindow();
  }).catch(error => {
    console.error("Could not start Local PDF Editor:", error);
    app.quit();
  });
}

app.on("window-all-closed", () => app.quit());
app.on("open-file", (event, filePath) => {
  event.preventDefault();
  const fileUrl = pathToFileURL(filePath).href;
  pendingFiles.push(fileUrl);
  if (app.isReady()) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      sendToRenderer({ type: "add-shared-pdf", fileUrl: pendingFiles.shift() });
      mainWindow.focus();
    } else {
      createWindow().catch(console.error);
    }
  }
});

ipcMain.on("get-extension-url-sync", (event, relativePath) => {
  event.returnValue = pathToFileURL(path.join(EXTENSION_ROOT, relativePath || "")).href;
});
ipcMain.handle("get-window-state", () => windowState());
ipcMain.handle("get-app-version", () => app.getVersion());
ipcMain.handle("set-window-state", (_event, update) => {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error("The application window is unavailable.");
  if (update.state === "fullscreen") {
    mainWindow.setFullScreen(true);
  } else {
    mainWindow.setFullScreen(false);
    if (update.state === "maximized") mainWindow.maximize();
    else if (update.state === "normal") mainWindow.unmaximize();
  }
  return windowState();
});
ipcMain.handle("get-opened-files", async () => ({ [HISTORY_KEY]: await readHistory() }));
ipcMain.handle("set-opened-files", async (_event, history) => {
  return enqueueHistoryUpdate(async () => {
    await writeHistory(history);
    mainWindow?.webContents.send("chrome-storage-changed", {
      [HISTORY_KEY]: { newValue: history }
    });
  });
});
ipcMain.handle("record-opened-file", async (_event, fileUrl, fileName, filePath) => {
  return enqueueHistoryUpdate(async () => {
    const fullPath = filePath || (() => {
      try {
        return fileURLToPath(fileUrl);
      } catch {
        return "";
      }
    })();
    const history = (await readHistory()).filter(file => file.path !== fullPath || !fullPath);
    history.unshift({
      url: fileUrl,
      name: fileName || path.basename(fullPath),
      path: fullPath,
      openedAt: Date.now()
    });
    const limited = history.slice(0, 50);
    await writeHistory(limited);
    mainWindow?.webContents.send("chrome-storage-changed", {
      [HISTORY_KEY]: { newValue: limited }
    });
  });
});
ipcMain.handle("open-pdf-dialog", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Open PDF",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "PDF documents", extensions: ["pdf"] }]
  });
  if (result.canceled) return { canceled: true };
  for (const filePath of result.filePaths) {
    sendToRenderer({
      type: "add-shared-pdf",
      fileUrl: pathToFileURL(filePath).href,
      fileName: path.basename(filePath),
      filePath
    });
  }
  return { canceled: false, count: result.filePaths.length };
});
ipcMain.handle("open-pdf-path", async (_event, filePath) => {
  if (!filePath || path.extname(filePath).toLowerCase() !== ".pdf") {
    throw new Error("The previous file path is not a PDF.");
  }
  const stats = await fs.stat(filePath);
  if (!stats.isFile()) throw new Error("The previous PDF no longer exists.");
  sendToRenderer({
    type: "add-shared-pdf",
    fileUrl: pathToFileURL(filePath).href,
    fileName: path.basename(filePath),
    filePath
  });
  return { ok: true };
});
ipcMain.handle("clear-opened-files", async () => {
  return enqueueHistoryUpdate(async () => {
    await writeHistory([]);
    mainWindow?.webContents.send("chrome-storage-changed", {
      [HISTORY_KEY]: { newValue: [] }
    });
  });
});
ipcMain.on("native-pdf-drop", async (_event, filePaths) => {
  try {
    let opened = false;
    for (const filePath of filePaths || []) {
      if (path.extname(filePath).toLowerCase() !== ".pdf") continue;
      const stats = await fs.stat(filePath);
      if (!stats.isFile()) continue;
      sendToRenderer({
        type: "add-shared-pdf",
        fileUrl: pathToFileURL(filePath).href,
        fileName: path.basename(filePath),
        filePath
      });
      opened = true;
    }
    if (opened && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  } catch (error) {
    console.error("Could not open dropped PDF:", error);
  }
});
ipcMain.handle("native-pdf-drop-buffer", async (_event, fileName, arrayBuffer) => {
  if (!fileName.toLowerCase().endsWith(".pdf")) throw new Error("Only PDF files can be dropped.");
  droppedFilesDirectory ||= await fs.mkdtemp(path.join(os.tmpdir(), "local-pdf-editor-"));
  const filePath = path.join(
    droppedFilesDirectory,
    `${randomUUID()}-${path.basename(fileName)}`
  );
  await fs.writeFile(filePath, Buffer.from(arrayBuffer));
  sendToRenderer({
    type: "add-shared-pdf",
    fileUrl: pathToFileURL(filePath).href,
    fileName,
    filePath
  });
  mainWindow?.show();
  mainWindow?.focus();
  return { ok: true };
});
app.on("before-quit", async () => {
  if (!droppedFilesDirectory) return;
  const directory = droppedFilesDirectory;
  droppedFilesDirectory = undefined;
  await fs.rm(directory, { recursive: true, force: true });
});
ipcMain.handle("close-document", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.close();
});
