const { BrowserWindow } = require("electron");
const { watchFirstPaint } = require("./first-paint.ts");
const {
  shortcutNames,
  shortcutFor,
  defaultPreferences,
} = require("../../shared/browser-preferences.ts");
const path = require("path");
const { toClientMessage } = require("../../shared/broadcast.ts");
function createMainWindow({
  APP_ROOT,
  store,
  broadcastToRenderer,
  onClose,
  onResize,
  privatePartition = "",
}) {
  const bounds = store?.getWindowBounds();
  const mainWindow = new BrowserWindow({
    width: bounds ? bounds.width : 960,
    height: bounds ? bounds.height : 680,
    x: bounds ? bounds.x : undefined,
    y: bounds ? bounds.y : undefined,
    minWidth: 750,
    minHeight: 500,
    title: privatePartition ? "Acuminata · 隐私窗口" : "Acuminata",
    icon: path.join(APP_ROOT, "build", "icon.png"),
    autoHideMenuBar: true,
    show: false,
    backgroundColor: "#000000",
    ...(process.platform === "win32"
      ? {
          titleBarStyle: "hidden",
          titleBarOverlay: { color: "#000000", symbolColor: "#767d88", height: 40 },
        }
      : {}),
    webPreferences: {
      preload: path.join(APP_ROOT, "out/preload/index.js"),
      ...(privatePartition
        ? { partition: privatePartition, additionalArguments: ["--acuminata-private"] }
        : {}),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // 外壳只该待在自己的页面里：不给它开新窗口，也不让它被导航走
  // （被注入的渲染层最省事的出口就是这两个）。
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());

  // 外壳是应用自己的界面，不该被缩放。Chromium 按 host 记住页面缩放（Ctrl+滚轮、
  // 触控板捏合都会改），dev 下外壳的 host 是 localhost，于是整个界面会一直小下去，
  // 而且换端口也没用。站点页是另一个 WebContents，它的缩放不受影响。
  mainWindow.webContents.on("zoom-changed", () => {
    mainWindow.webContents.setZoomFactor(1);
  });
  mainWindow.webContents.on("did-finish-load", () => {
    mainWindow.webContents.setZoomFactor(1);
  });

  // CSP：只放行自己的脚本与样式、远程封面图与字体。开发时 Vite 的 HMR 要内联脚本与
  // websocket，交给 dev server 自己管，所以只在打包后加。
  if (!process.env.ELECTRON_RENDERER_URL) {
    mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
              "font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; " +
              "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
          ],
        },
      });
    });
  }

  if (!privatePartition) watchFirstPaint(mainWindow);
  mainWindow.once("ready-to-show", () => mainWindow.show());

  // 开发时走 Vite 的 dev server，打包后走构建产物（out/renderer/index.html）。
  // 路径按构建输出算：__dirname = out/main。
  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(
      privatePartition
        ? new URL("?private", process.env.ELECTRON_RENDERER_URL).href
        : process.env.ELECTRON_RENDERER_URL,
    );
  } else {
    mainWindow.loadFile(
      path.join(APP_ROOT, "out/renderer/index.html"),
      privatePartition ? { query: { private: "" } } : {},
    );
  }

  // 启动时损坏的库要报给用户（不能只写控制台——打包后用户看不到），窗口加载完再发。
  mainWindow.webContents.once("did-finish-load", () => {
    if (store?.recovered) {
      broadcastToRenderer(
        toClientMessage("databaseRecovered", {
          backupPath: store.recovered.backupPath,
        }),
      );
    }
  });

  let closing = false;
  let approved = false;
  mainWindow.on("close", async (event) => {
    if (approved) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    try {
      if (!(await onClose()) || mainWindow.isDestroyed()) return;
      store?.saveWindowBounds(mainWindow.getBounds());
      approved = true;
      mainWindow.close();
    } finally {
      closing = false;
    }
  });
  mainWindow.on("resize", onResize);
  if (process.argv.includes("--dev")) {
    mainWindow.webContents.openDevTools();
  }
  return mainWindow;
}
// 网页和外壳各有自己的键盘焦点。只转发已知快捷键，保留网页的其它按键。
function onBrowserKey(mainWindow, event, input, preferences = defaultPreferences) {
  if (input.type !== "keyDown" || input.isComposing || input.alt) return;
  if (!(process.platform === "darwin" ? input.meta : input.control)) return;
  const key = input.key.toLowerCase();
  let shortcut;
  if (key === "+" || key === "=") shortcut = "zoomIn";
  else if (key === "tab") shortcut = input.shift ? "previous" : "tab";
  else if (!input.shift && /^[1-9]$/.test(key)) shortcut = `tab-${key}`;
  else if (!input.shift && (key === "-" || key === "0"))
    shortcut = key === "-" ? "zoomOut" : "zoomReset";
  else {
    const chord = "Ctrl+" + (input.shift ? "Shift+" : "") + key.toUpperCase();
    shortcut = shortcutNames.find((name) => shortcutFor(preferences, name) === chord);
  }
  if (!shortcut) return;
  event.preventDefault();
  if (input.isAutoRepeat && key !== "tab" && !shortcut.startsWith("zoom")) return;
  const shell = mainWindow.webContents;
  if (["l", "h", "j", "tabs", "quick", "f", "bookmarks"].includes(shortcut)) shell.focus();
  shell.send("browser:shortcut", shortcut);
}

module.exports = { createMainWindow, onBrowserKey };
