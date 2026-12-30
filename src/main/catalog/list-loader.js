const { BrowserWindow } = require("electron");
const { fetchStaticList } = require("../../modules/catalog/html.ts");
const { isHsckFile } = require("../../shared/hsck.ts");
const { collectListEntries } = require("../../modules/adapters/parser.ts");
function createListLoader(store, isStopped, partition) {
  // ── 候选抓取 ────────────────────────────────────────────────────────────────
  // 1wck 直接解析静态 HTML；其余适配器沿用 ADR-0005 的隐藏窗口，
  // 然后在渲染后的 DOM 上跑同一套 collect 选择器（同一个自足函数）。
  // 手动抓取或用户开启的同步任务，每次只处理一个列表页。

  /** 读取一页列表，静态和动态页面共用相同的选择器。 */
  async function loadListEntries(listDecl, pageUrl, nextUrl, verifying = false) {
    if (
      listDecl.entryPath &&
      (verifying ||
        store
          .getAdapters()
          .some((pkg) => isHsckFile(pkg.file) && pkg.list?.some((l) => l.url === listDecl.url)))
    ) {
      return fetchStaticList(listDecl, pageUrl, nextUrl, (host) => {
        if (!verifying && !isStopped()) store.writeBrowserData("default", "catalogRedirect", host);
      });
    }
    const win = new BrowserWindow({
      show: false,
      webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    let timer;
    try {
      await Promise.race([
        win.loadURL(pageUrl),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("列表页载入超时")), 20000);
        }),
      ]);
      const landing = new URL(win.webContents.getURL());
      const requestedPage = new URL(pageUrl);
      if (landing.origin !== requestedPage.origin) {
        if (
          !verifying &&
          !isStopped() &&
          landing.protocol === "https:" &&
          !landing.port &&
          store.getAdapters().some((pkg) => isHsckFile(pkg.file) && pkg.list?.includes(listDecl))
        ) {
          store.writeBrowserData("default", "catalogRedirect", landing.hostname);
        }
        throw new Error("列表页跳转至 " + landing.origin + "，请检查站点地址");
      }
      const expr = `(${collectListEntries.toString()})(${JSON.stringify(listDecl)}, document, location.href)`;
      for (let i = 0; i < 25; i++) {
        const entries = await win.webContents.executeJavaScript(expr, true);
        if (entries?.length) {
          const landed = new URL(win.webContents.getURL());
          const requested = new URL(pageUrl);
          if (
            landed.origin !== requested.origin ||
            (listDecl.entryPath && landed.pathname !== requested.pathname)
          )
            throw new Error("列表页跳转至 " + landed.origin + "，请检查站点地址");
          const hasNext =
            !!nextUrl &&
            (await win.webContents.executeJavaScript(
              `Array.from(document.links).some(a => a.href === ${JSON.stringify(nextUrl)})`,
            ));
          return { entries, hasNext };
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      return { entries: [], hasNext: false };
    } finally {
      clearTimeout(timer);
      if (!win.isDestroyed()) win.destroy();
    }
  }
  return loadListEntries;
}
module.exports = { createListLoader };
