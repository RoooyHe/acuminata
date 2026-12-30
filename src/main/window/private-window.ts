import { randomUUID } from "node:crypto";
import { createBrowser } from "../browser/index.js";
import { registerTabRoutes } from "../ipc/browser.ts";
import { createTransport } from "../ipc/transport.ts";
import { createBrowserShell } from "./browser-shell.js";
import { createMainWindow, onBrowserKey } from "./main-window.js";

// 隐私窗口复用标签内核。外壳和网页各用独立的内存分区，均不连接 RecordStore。
export function privateWindows(APP_ROOT: string, getProxyUrl: () => string | null) {
  let current: ReturnType<typeof create> | undefined;
  function create() {
    const id = randomUUID();
    const partition = "private-" + id;
    let closing: Promise<boolean> | undefined;
    const mainWindow = createMainWindow({
      APP_ROOT,
      privatePartition: "shell-" + id,
      store: null,
      broadcastToRenderer: undefined,
      onResize: () => sitePage.layout(),
      onClose: () => prepare(),
    });
    const shortcut = (event, input) => onBrowserKey(mainWindow, event, input);
    mainWindow.webContents.on("before-input-event", shortcut);
    const sitePage = createBrowser({
      hostWindow: mainWindow,
      privateWindow: true,
      getProfile: () => ({ id, partition }),
      getAdapters: () => [],
      getWatchlist: () => [],
      onVisit: () => null,
      onBrowserKey: shortcut,
      onStateChange: () => shell.publishBrowserState(),
      getProxyUrl,
    });
    const shell = createBrowserShell({ APP_ROOT, store: null, mainWindow, sitePage });
    const { handle, browserRoute } = createTransport(mainWindow.webContents.ipc, shell.ipc);
    registerTabRoutes(handle, shell.ipc.browser, browserRoute);
    const pages = sitePage.session;
    const chrome = mainWindow.webContents.session;
    function prepare(): Promise<boolean> {
      if (!closing) {
        closing = sitePage.prepareToClose().then((ok) => {
          if (!ok) closing = undefined;
          return ok;
        });
      }
      return closing!;
    }
    mainWindow.once("closed", () => {
      current = undefined;
      pages.setPermissionCheckHandler(null);
      pages.setPermissionRequestHandler(null);
      chrome.webRequest.onHeadersReceived(null);
      void Promise.allSettled([pages.closeAllConnections(), pages.clearData(), chrome.clearData()]);
    });
    return { mainWindow, prepare, applyProxy: sitePage.applyProxy };
  }
  return {
    open() {
      current ??= create();
      if (current.mainWindow.isMinimized()) current.mainWindow.restore();
      current.mainWindow.focus();
    },
    applyProxy() {
      current?.applyProxy();
    },
    async close() {
      const window = current;
      if (!window) return true;
      if (!(await window.prepare())) return false;
      if (!window.mainWindow.isDestroyed()) window.mainWindow.close();
      return true;
    },
  };
}
