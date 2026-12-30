const { WebContentsView, Menu, dialog } = require("electron");
const { log } = require("../logger.ts");
const { shortcutFor } = require("../../shared/browser-preferences.ts");
const path = require("path");
function createBrowserShell({ APP_ROOT, store, mainWindow, sitePage }) {
  let ratingView;
  let browserMode = "browser";
  function getBrowserState() {
    return { mode: browserMode, ...sitePage.getState() };
  }

  function publishBrowserState() {
    if (sitePage && mainWindow && !mainWindow.isDestroyed()) {
      const state = getBrowserState();
      mainWindow.webContents.send("browser:state", state);
      updateRatingOverlay(state);
    }
  }

  function rateableTab(state) {
    if (state.mode !== "browser") return null;
    const tab = state.tabs.find(({ id }) => id === state.activeTabId);
    if (!tab?.url || tab.reader || !tab.recordId || !tab.capabilities.includes("rating"))
      return null;
    return tab;
  }

  function rateFromOverlay(tabId, recordId, value) {
    const tab = rateableTab(getBrowserState());
    if (!tab || tab.id !== tabId || tab.recordId !== recordId) return;
    const record = store.getRecordById(recordId);
    if (!record) return;
    const rating = record.rating === value ? 0 : value;
    store.setRecordRating(recordId, rating);
    if (rating && tab.ratingAfter === "close") sitePage.closeTab(tabId);
    else if (rating && tab.ratingAfter === "back") browserAction("back");
    publishBrowserState();
  }

  function updateRatingOverlay(state) {
    const tab = rateableTab(state);
    const record = tab && store.getRecordById(tab.recordId);
    if (!record) {
      ratingView?.setVisible(false);
      return;
    }

    if (!ratingView) {
      ratingView = new WebContentsView({
        webPreferences: {
          preload: path.join(APP_ROOT, "out/preload/index.js"),
          additionalArguments: ["--acuminata-rating-overlay"],
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      ratingView.setBackgroundColor("#00000000");
      ratingView.setVisible(false);
      const contents = ratingView.webContents;
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", (event) => event.preventDefault());
      contents.once("did-finish-load", publishBrowserState);
      mainWindow.contentView.addChildView(ratingView);
      const load = process.env.ELECTRON_RENDERER_URL
        ? contents.loadURL(new URL("?rating-overlay", process.env.ELECTRON_RENDERER_URL).href)
        : contents.loadFile(path.join(APP_ROOT, "out/renderer/index.html"), {
            query: { "rating-overlay": "" },
          });
      load.catch((error) => log.error("rating-overlay:load", { error: error.message }));
      return;
    }
    if (ratingView.webContents.isLoading()) {
      ratingView.setVisible(false);
      return;
    }

    const { width, height } = mainWindow.getContentBounds();
    const end =
      state.split?.left === tab.id ? Math.round((width * state.split.ratio) / 100) : width;
    ratingView.setBounds({ x: end - 186, y: height - 60, width: 170, height: 44 });
    if (mainWindow.contentView.children.at(-1) !== ratingView)
      mainWindow.contentView.addChildView(ratingView);
    ratingView.webContents.send("rating-overlay:state", {
      tabId: tab.id,
      recordId: record.id,
      rating: record.rating,
    });
    ratingView.setVisible(true);
  }

  function setBrowserMode(mode) {
    if (mode !== "browser" && mode !== "settings") throw new Error("无效的浏览器模式");
    browserMode = mode;
    sitePage.layout();
    const target =
      mode === "browser" &&
      sitePage.webContents?.getURL() &&
      !getBrowserState().tabs.find((t) => t.id === sitePage.webContents?.id)?.reader
        ? sitePage.webContents
        : mainWindow.webContents;
    target.focus();
    publishBrowserState();
    return getBrowserState();
  }

  function navigateBrowser(address) {
    sitePage.open(address);
    return setBrowserMode("browser");
  }

  function browserAction(action) {
    browserMode = "browser";
    sitePage.action(action);
    sitePage.layout();
    publishBrowserState();
    return getBrowserState();
  }

  function dispose() {
    if (ratingView) {
      mainWindow.contentView.removeChildView(ratingView);
      ratingView.webContents.close();
      ratingView = undefined;
    }
  }
  async function tabCommand(id, command) {
    if (command.type !== "menu") {
      if (await sitePage.tabCommand(id, command)) setBrowserMode("browser");
      return;
    }
    const { tabs, activeTabId, profileId, split, splits } = getBrowserState();
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return;
    const current = tabs.find((t) => t.id === activeTabId);
    const groups = [...new Set(tabs.map((t) => t.group).filter(Boolean))];
    let name = "新分组";
    for (let n = 2; groups.includes(name); n++) name = "新分组 " + n;
    const groupItem = (label, group) => ({
      label: label.replaceAll("&", "&&"),
      enabled: group !== tab.group,
      click: () =>
        sitePage
          .organizeTabs(profileId, { type: "group", ids: [id], name: group })
          .catch((error) => log.error("tab:group", { error: error.message })),
    });
    const item = (label, type, enabled = true) => ({
      label,
      enabled,
      click: () =>
        tabCommand(id, { type }).catch((error) => {
          if (type === "sleep" && !mainWindow.isDestroyed())
            void dialog.showMessageBox(mainWindow, { message: error.message, buttons: ["知道了"] });
          else log.error("tab:menu", { error: error.message });
        }),
    });
    Menu.buildFromTemplate([
      item(tab.pinned ? "取消固定" : "固定标签页", "pin"),
      item(tab.muted ? "取消静音" : "标签页静音", "mute"),
      item("复制标签页", "duplicate", /^https?:/.test(tab.url)),
      ...(store && !tab.pinned
        ? [
            {
              label: "移至标签组",
              submenu: [
                groupItem("新建标签组", name),
                ...groups.map((g) => groupItem(g, g)),
                ...(tab.group ? [groupItem("移出标签组", "")] : []),
              ],
            },
          ]
        : []),
      ...(splits.some((p) => p.left === id || p.right === id)
        ? [item("退出分屏", "exitSplit")]
        : []),
      ...(split && (split.left === id || split.right === id)
        ? []
        : [
            item(
              "与当前标签分屏",
              "split",
              id !== activeTabId && !!tab.url && !!current?.url && !current.reader,
            ),
          ]),
      item(
        "休眠此标签页",
        "sleep",
        tab.id !== activeTabId &&
          id !== split?.left &&
          id !== split?.right &&
          !tab.pinned &&
          !tab.sleeping &&
          !!tab.url,
      ),
      item("休眠空闲后台标签页", "sleepOthers", tabs.length > 1),
      { type: "separator" },
      item(
        "重新打开关闭的标签页  " + shortcutFor(sitePage.preferences, "reopen"),
        "reopen",
        sitePage.canReopen(),
      ),
      item(
        "关闭其他标签页",
        "closeOthers",
        tabs.some((t) => t !== tab && !t.pinned),
      ),
      item(
        "关闭右侧标签页",
        "closeRight",
        tabs.slice(tabs.indexOf(tab) + 1).some((t) => !t.pinned),
      ),
      { label: "关闭标签页", click: () => sitePage.closeTab(id) },
    ]).popup({ window: mainWindow });
  }
  return {
    dispose,
    setBrowserMode,
    publishBrowserState,
    getMode: () => browserMode,
    ipc: {
      openSitePage: navigateBrowser,
      browser: {
        getState: getBrowserState,
        tabCommand,
        collections: sitePage.collections,
        readingSnapshot: sitePage.readingSnapshot,
        async organizeTabs(profile, action) {
          const count = await sitePage.organizeTabs(profile, action);
          if (action.type === "restore") setBrowserMode("browser");
          return count;
        },
        setPreferences: sitePage.setPreferences,
        tabMemory: sitePage.tabMemory,
        downloadInfo: sitePage.downloadInfo,
        controlDownload: sitePage.controlDownload,
        history: () => sitePage.history(),
        permissions: sitePage.permissions,
        resetPermission: sitePage.resetPermission,
        clearBrowserData: sitePage.clearBrowserData,
        continueWatching: () => sitePage.continueWatching(),
        navigate: navigateBrowser,
        openResult(profile, id, url, target) {
          sitePage.openResult(profile, id, url, target);
          setBrowserMode("browser");
        },
        action: browserAction,
        setMode: setBrowserMode,
        newTab: () => {
          sitePage.newTab();
          return setBrowserMode("browser");
        },
        activateTab: (tabId) => {
          sitePage.activateTab(tabId);
          return setBrowserMode("browser");
        },
        closeTab: async (tabId) => {
          await sitePage.closeTab(tabId);
          return getBrowserState();
        },
      },
      getShellWebContents: () => mainWindow.webContents,
      getRatingWebContents: () => ratingView?.webContents,
      rateFromOverlay,
    },
  };
}
module.exports = { createBrowserShell };
