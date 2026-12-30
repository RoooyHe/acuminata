// 插件脚本的沙箱：一个包一个隐藏的、沙箱化的 WebContents（ADR-0023）。
//
// 为什么是它：`utilityProcess` 有 Node.js，第三方脚本不该拿到；`vm` 模块不是安全边界；
// 另起 WASM / QuickJS 要新依赖。Electron 的 `sandbox: true` 是 Chromium 自己的进程级沙箱，
// 脚本拿不到 Node、文件、网络（下面把网络整段掐掉）。
//
// 脚本能做的事只有一件：调 `api.invoke(tool, args)`，那会回到主进程、过网关
// （调用方 `plugin:<id>`，要授权、留审计）。脚本的返回值必须是能 JSON 化的东西。

const { BrowserWindow, ipcMain, session, app } = require("electron");
const path = require("path");

const PARTITION = "in-memory:plugin-sandbox";
const CALL_TIMEOUT_MS = 10000;

function createPluginSandbox({ gateway, preloadPath = "" }) {
  /** 插件 id → 它的沙箱窗口。懒建：第一次调它的工具时才建。 */
  const windows = new Map();
  /** webContents.id → 插件 id：`plugin:invoke` 靠它认调用方，认不出来就拒。 */
  const owner = new Map();

  // 网络整段掐掉：沙箱里的脚本不许发任何请求（页面正文不能被它带出去）。
  const sandboxSession = session.fromPartition(PARTITION);
  sandboxSession.webRequest.onBeforeRequest((_details, callback) => callback({ cancel: true }));

  ipcMain.handle("plugin:invoke", async (event, tool, args) => {
    const id = owner.get(event.sender.id);
    if (!id) throw new Error("插件沙箱：认不出调用方");
    return gateway.invoke(`plugin:${id}`, tool, args);
  });

  function createWindow(id) {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: PARTITION,
        // 缺省按应用根算（打包后是 asar 根）；测试里 `electron 某脚本.js` 会让 getAppPath() 变成脚本所在目录，所以留了显式入口。
        preload: preloadPath || path.join(app.getAppPath(), "src/preload/plugin.js"),
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    owner.set(win.webContents.id, id);
    win.on("closed", () => {
      owner.delete(win.webContents.id);
      windows.delete(id);
    });
    return win;
  }

  async function ensure(id, pkg) {
    let entry = windows.get(id);
    if (entry && !entry.win.isDestroyed()) return entry;
    const win = createWindow(id);
    entry = { win, loaded: false };
    windows.set(id, entry);
    await win.loadURL("about:blank");
    const api = `Object.freeze({ id: ${JSON.stringify(id)}, invoke: (tool, args) => window.acuminataPlugin.invoke(tool, args) })`;
    await win.webContents.executeJavaScript(
      `(() => { window.__pluginTools = (${pkg.script})(${api}) || {}; return Object.keys(window.__pluginTools); })()`,
      true,
    );
    entry.loaded = true;
    return entry;
  }

  async function call(id, pkg, tool, args) {
    const entry = await ensure(id, pkg);
    // 结果必须在页面里就 JSON 化：DOM 节点、函数、带环的对象都过不来，脚本作者当场看到错误。
    const expr = `(async () => JSON.parse(JSON.stringify(await window.__pluginTools[${JSON.stringify(tool)}](${JSON.stringify(args ?? {})})) ?? null))()`;
    let timer;
    try {
      return await Promise.race([
        entry.win.webContents.executeJavaScript(expr, true),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`插件工具超时（${CALL_TIMEOUT_MS}ms）`)),
            CALL_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (e) {
      // 超时说明那个渲染进程卡死了（死循环之类）：下次调用重建窗口；强杀与销毁放到下一个事件循环，
      // 不让主进程陪着卡死的渲染进程等。
      if (String((e && e.message) || e).includes("超时")) {
        windows.delete(id);
        setTimeout(() => {
          try {
            if (!entry.win.isDestroyed()) {
              entry.win.webContents.forcefullyCrashRenderer();
              entry.win.destroy();
            }
          } catch (cleanupError) {
            /* 已经没了 */
          }
        }, 0);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 销毁所有沙箱窗口（重载包、退出时用）。 */
  function dispose() {
    ipcMain.removeHandler("plugin:invoke");
    for (const entry of windows.values()) {
      if (!entry.win.isDestroyed()) entry.win.destroy();
    }
    windows.clear();
    owner.clear();
  }

  return { call, dispose };
}

module.exports = { createPluginSandbox };
