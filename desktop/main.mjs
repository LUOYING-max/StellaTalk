import { app, BrowserWindow, ipcMain, Menu, session, shell } from "electron";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_ID, APP_NAME, SESSION_PARTITION, SITE_URL } from "./config.mjs";
import { createDshTransport } from "./dsh-transport.mjs";

const directory = dirname(fileURLToPath(import.meta.url));
const siteOrigin = new URL(SITE_URL).origin;
const offlinePage = join(directory, "offline.html");
let window;
let dshTransport;

for (const method of ["request", "openSocket", "sendSocket", "closeSocket"]) {
  ipcMain.handle(`dsh-host:${method}`, async (event, value) => {
    const contents = window?.webContents;
    if (!contents || contents.isDestroyed() || event.sender !== contents
      || event.senderFrame !== contents.mainFrame || !isSiteURL(event.senderFrame.url) || !dshTransport)
      throw new Error("DSH_FORBIDDEN");
    return dshTransport[method](value);
  });
}

app.setName(APP_NAME);
if (!app.commandLine.hasSwitch("user-data-dir")) {
  const userDataDirectory = join(app.getPath("appData"), "T-link");
  mkdirSync(userDataDirectory, { recursive: true });
  app.setPath("userData", userDataDirectory);
}
if (process.platform === "win32") app.setAppUserModelId(APP_ID);

function isSiteURL(value) {
  try {
    const url = new URL(value);
    return url.origin === siteOrigin && !url.username && !url.password;
  } catch {
    return false;
  }
}

function openExternal(value) {
  try {
    const url = new URL(value);
    if (["https:", "http:", "mailto:"].includes(url.protocol) && !url.username && !url.password) {
      void shell.openExternal(url.href).catch((error) => console.error("打开链接失败:", error.message));
    }
  } catch {
    // Ignore malformed links and protocols that launch local programs.
  }
}

function navigate(url = SITE_URL) {
  if (!window || window.isDestroyed()) return;
  void window.loadURL(url).catch((error) => console.error("网页加载失败:", error.message));
}

function retry() {
  if (isSiteURL(window?.webContents.getURL())) window.webContents.reload();
  else navigate();
}

function showOffline() {
  if (!window || window.isDestroyed()) return;
  void window.loadFile(offlinePage).catch((error) => console.error("重试页面加载失败:", error.message));
}

function createWindow() {
  window = new BrowserWindow({
    title: APP_NAME,
    width: 1200,
    height: 820,
    minWidth: 760,
    minHeight: 560,
    show: false,
    backgroundColor: "#ffffff",
    icon: join(directory, "..", "assets", "android-icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      partition: SESSION_PARTITION,
      preload: join(directory, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
    },
  });
  const contents = window.webContents;
  dshTransport = createDshTransport((data) => {
    if (!contents.isDestroyed() && isSiteURL(contents.getURL())) contents.send("dsh-host:socketEvent", data);
  });
  contents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (!inPlace && mainFrame) {
      dshTransport?.dispose();
      dshTransport = createDshTransport((data) => {
        if (!contents.isDestroyed() && isSiteURL(contents.getURL())) contents.send("dsh-host:socketEvent", data);
      });
    }
  });
  contents.on("destroyed", () => { dshTransport?.dispose(); dshTransport = undefined; });
  window.once("ready-to-show", () => window?.show());
  window.on("closed", () => { dshTransport?.dispose(); dshTransport = undefined; window = undefined; });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSiteURL(url)) navigate(url);
    else openExternal(url);
    return { action: "deny" };
  });
  const guardNavigation = (event, url) => {
    if (isSiteURL(url)) return;
    event.preventDefault();
    openExternal(url);
  };
  window.webContents.on("will-navigate", guardNavigation);
  window.webContents.on("will-redirect", (event, url, _isInPlace, isMainFrame) => {
    if (isMainFrame) guardNavigation(event, url);
  });
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  window.webContents.on("did-fail-load", (_event, code, _description, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && isSiteURL(url)) showOffline();
  });
  window.webContents.on("render-process-gone", showOffline);
  navigate();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  void app.whenReady().then(() => {
    const webSession = session.fromPartition(SESSION_PARTITION);
    const allowedPermissions = new Set(["notifications", "clipboard-sanitized-write", "persistent-storage", "fullscreen"]);
    const allowPermission = (contents, permission, requestingURL) =>
      allowedPermissions.has(permission) && isSiteURL(requestingURL) && isSiteURL(contents?.getURL());
    webSession.setPermissionCheckHandler((contents, permission, requestingOrigin) =>
      allowPermission(contents, permission, requestingOrigin));
    webSession.setPermissionRequestHandler((contents, permission, callback, details) =>
      callback(details.isMainFrame && allowPermission(contents, permission, details.requestingUrl)));

    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {
        label: "应用",
        submenu: [
          { label: "返回首页", accelerator: "CmdOrCtrl+Home", click: () => navigate() },
          { label: "在浏览器中打开", click: () => openExternal(SITE_URL) },
          { type: "separator" },
          { label: "退出", role: "quit" },
        ],
      },
      {
        label: "编辑",
        submenu: [
          { label: "撤销", role: "undo" },
          { label: "重做", role: "redo" },
          { type: "separator" },
          { label: "剪切", role: "cut" },
          { label: "复制", role: "copy" },
          { label: "粘贴", role: "paste" },
          { label: "全选", role: "selectAll" },
        ],
      },
      {
        label: "查看",
        submenu: [
          { label: "刷新", accelerator: "CmdOrCtrl+R", click: retry },
          { label: "刷新", accelerator: "F5", click: retry, visible: false },
          { label: "实际大小", role: "resetZoom" },
          { label: "放大", role: "zoomIn" },
          { label: "缩小", role: "zoomOut" },
          { type: "separator" },
          { label: "全屏", role: "togglefullscreen" },
        ],
      },
    ]));
    createWindow();
    app.on("activate", () => { if (!window) createWindow(); });
  }).catch((error) => {
    console.error("桌面应用启动失败:", error);
    app.quit();
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
