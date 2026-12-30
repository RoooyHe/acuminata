const { app, WebContentsView, Menu, dialog } = require("electron");
const { randomUUID } = require("crypto");
const { matchBySites } = require("../../modules/adapters/parser.ts");
const { isWebAddress } = require("./address");
const { createSessions, PARTITION } = require("./sessions");
const { createCapture, sitePackage } = require("./capture");
const { createPageInteraction } = require("./interaction");
const { createPageEnhancements } = require("./page-enhancements");
const { createPlayback } = require("./playback");
const { createTakeover } = require("./takeover");
const { createNavigation, resetPageState } = require("./navigation");
const { createTabControls, applyTabFlags } = require("./tab-controls.ts");
const { createTabWorkspace, arrangeTabs } = require("./tab-workspace.ts");
const { splitSide, canSavePage } = require("../../shared/tab-workspace.ts");
const { createSplitLayout, indexSplits } = require("./split-layout.ts");
const { loadPreferences } = require("./preferences.ts");
const { bindGestures } = require("./gestures.ts");
const { canRelease, eligibleForSleep } = require("./tab-sleep.ts");
const { openPdf, printPage } = require("./page-files.ts");
const { createReader, stopReading, readingSnapshot } = require("./reader.ts");
// 标签栏 40 + 工具栏 48 + 书签栏 28。
const BROWSER_CHROME_HEIGHT = 116;
/**
 * @param {Object} deps
 * @param {() => string} deps.sitePreloadPath
 * @param {Electron.BrowserWindow} deps.hostWindow 唯一的可见应用窗口
 * @param {() => Array<Object>} deps.getAdapters 桌面端加载的适配器
 * @param {() => Array<Object>} deps.getWatchlist 登记站点
 * @param {(incoming:Object) => Object} deps.onVisit 一条访问的来料；交给写入路径
 * @param {(siteKey:string, paths:Array<string>) => Object} [deps.getVisitStatus]
 *        一批路径的访问状态（链接状态能力用）
 * @param {(file:string, message:string) => void} [deps.onAdapterWarning] 播放规则失效告警
 * @param {() => void} [deps.onStateChange] 地址、标签、载入状态或错误变化
 * @param {() => "browser"|"settings"} [deps.getMode] 主窗口当前的显示模式
 */
function createBrowser({
  hostWindow,
  sitePreloadPath,
  privateWindow = false,
  getTranslationConfig = null,
  getAdapters,
  getWatchlist,
  onVisit,
  findRestoredVisit = () => null,
  getVisitStatus = () => ({}),
  onAdapterWarning = () => {},
  onStateChange = () => {},
  onPermissionsChanged = () => {},
  getMode = () => "browser",
  onBrowserKey = () => {},
  // 下载：内核只管把「开始 / 进度 / 结束」交出去，落库与界面是 store 的事。
  onVideoDownload = null,
  onDownloadStart = () => null,
  onDownloadProgress = () => {},
  onDownloadDone = () => {},
  // 当前 Profile（决定用哪个 partition 建标签页）。
  getProfile = () => ({ id: "default", partition: PARTITION }),
  // Clash 内核的 mixed 端口（没起内核就是 null）；开始播放时调一次 onPlaylist。
  getProxyUrl = () => null,
  onPlaylist = () => {},
  readBrowserData = (_profileId, _key, fallback) => fallback,
  writeBrowserData = () => {},
}) {
  let closingAll = false;
  let shuttingDown = false;
  const tabs = new Map();
  const mediaTabs = new Map();
  let activeTabId = 0;
  const splits = createSplitLayout();
  const currentSplit = () => splits.find(activeTabId);
  let previousActive;
  const reader = createReader(
    hostWindow,
    dialog,
    privateWindow ? null : getTranslationConfig,
    activeTab,
    notifyStateChange,
  );
  const controls = createTabControls({
    tabs,
    activeTab,
    createTab,
    isLive,
    requestClose,
    activateTab,
    publishState,
    notifyStateChange,
    canChange: () => !closingAll && !shuttingDown && !hostWindow.isDestroyed(),
  });

  function isLive(tab) {
    return tabs.get(tab.id) === tab && !tab.contents.isDestroyed();
  }

  function activeTab() {
    const tab = tabs.get(activeTabId);
    return tab && !tab.contents.isDestroyed() ? tab : null;
  }

  const profileId = () => (getProfile() || {}).id || "default";
  const read = (key, fallback, id = profileId()) => readBrowserData(id, key, fallback);
  const write = (key, value, id = profileId()) => writeBrowserData(id, key, value);
  const workspace = createTabWorkspace({
    tabs,
    checkProfile,
    read: () => read("tabCollections", []),
    write: (entries) => write("tabCollections", entries),
    getState,
    notify: notifyStateChange,
    requestClose,
    restore(pages, index, pairs) {
      const added = pages.map((page) => {
        const tab = createTab();
        applyTabFlags(tab, page);
        tab.deferredUrl = page.url;
        tab.deferredTitle = page.title;
        return tab;
      });
      arrangeTabs(tabs);
      splits.restore(pairs, added);
      activateTab((added[index] || added[0]).id);
    },
  });
  let preferences = loadPreferences(read("preferences", null));

  const {
    sessionFor,
    proxyFor,
    currentPartition,
    applyProxy,
    currentPermissions,
    downloadInfo,
    controlDownload,
  } = createSessions({
    privateWindow,
    hostWindow,
    activeTab,
    tabs,
    mediaTabs,
    isLive,
    getAdapters,
    getProfile,
    profileId,
    getProxyUrl,
    onPlaylist,
    onVideoDownload,
    onDownloadStart,
    onDownloadProgress,
    onDownloadDone,
    onPermissionsChanged,
  });
  const { capture, matchedPackages } = createCapture({
    isLive,
    getWatchlist,
    getAdapters,
    onVisit,
    findRestoredVisit,
  });
  const { playbackKey, trackPlayback, continueWatching } = createPlayback({
    isLive,
    getWatchlist,
    getAdapters,
    profileId,
    read,
    write,
    titleFor,
    publishState,
  });
  const { hideAds, repaintLinkStatuses, paintLinkStatuses } = createPageEnhancements({
    isLive,
    tabs,
    matchedPackages,
    getWatchlist,
    getAdapters,
    getVisitStatus,
    read,
    playbackKey,
  });
  const { takeover, cancelMediaDetection, openForMedia } = createTakeover({
    hostWindow,
    activeTab,
    isLive,
    layout,
    matchedPackages,
    read,
    playbackKey,
    trackPlayback,
    repaintLinkStatuses,
    onAdapterWarning,
    publishState,
  });
  const { open, openInTab, action, bindNavigation } = createNavigation({
    hostWindow,
    activeTab,
    isLive,
    layout,
    getState,
    notifyStateChange,
    publishState,
    cancelMediaDetection,
    rememberPage,
    capture,
    paintLinkStatuses,
    takeover,
    hideAds,
  });
  function rememberPage(tab) {
    const url = tab.contents.getURL();
    if (!isWebAddress(url) || !tabs.has(tab.id) || tab.loadError) return;
    const entries = read("history", []);
    const previous = entries.find((entry) => entry.url === url);
    const timestamp = Date.now();
    const visits = (previous?.visits || 0) + (tab.historyUrl === url && previous ? 0 : 1);
    tab.historyUrl = url;
    write(
      "history",
      [
        { url, title: titleFor(tab), timestamp, visits },
        ...entries.filter((entry) => entry.url !== url),
      ].slice(0, 2000),
    );
  }

  function rememberTabs() {
    const live = Array.from(tabs.values()).filter(isLive);
    const urls = live
      .map((tab) => tab.deferredUrl || tab.requestedUrl || tab.contents.getURL())
      .map((url) => (isWebAddress(url) ? url : ""));
    const snapshot = {
      urls,
      splits: indexSplits(
        splits.all,
        live.map((tab, i) => (urls[i] ? tab.id : undefined)),
      ),
      active: live.findIndex((tab) => tab.id === activeTabId),
      flags: live.map((tab) => ({
        pinned: !!tab.pinned,
        muted: !!tab.muted,
        group: tab.group,
        folded: !!tab.folded,
      })),
    };
    if (JSON.stringify(snapshot) !== JSON.stringify(read("tabs", null))) write("tabs", snapshot);
  }

  function restoreTabs() {
    splits.clear();
    const snapshot = read("tabs", { urls: [], active: 0 });
    const restored = (snapshot.urls.length ? snapshot.urls : [""]).map((url, index) => {
      const tab = createTab();
      applyTabFlags(tab, snapshot.flags?.[index] || {});
      if (isWebAddress(url)) tab.deferredUrl = url;
      return tab;
    });
    activeTabId = (restored[snapshot.active] || restored[0]).id;
    splits.restore(
      snapshot.splits,
      restored.map((tab) => (tab.deferredUrl ? tab : undefined)),
    );
    loadVisible();
  }

  function loadVisible() {
    const split = currentSplit();
    loadDeferred(activeTab());
    if (split) loadDeferred(tabs.get(split.left === activeTabId ? split.right : split.left));
  }

  function loadDeferred(tab) {
    if (!tab?.deferredUrl) return;
    const url = tab.deferredUrl;
    tab.deferredUrl = "";
    openInTab(tab, url, true);
  }
  function layout() {
    if (!hostWindow || hostWindow.isDestroyed()) return;
    if (previousActive !== activeTabId) {
      const previous = tabs.get(previousActive);
      if (previous) {
        previous.lastActive = Date.now();
        previous.translation?.abort();
      }
      previousActive = activeTabId;
    }
    const { width, height } = hostWindow.getContentBounds();
    if (activeTab()?.reader) splits.remove(activeTabId);
    const split = currentSplit();
    const middle = split ? Math.round((width * split.ratio) / 100) : 0;
    for (const tab of tabs.values()) {
      const side = splitSide(split, tab.id);
      tab.view.setBounds({
        x: side === "right" ? middle + 1 : 0,
        y: BROWSER_CHROME_HEIGHT,
        width: side ? Math.max(0, (side === "left" ? middle : width - middle) - 1) : width,
        height: Math.max(0, height - BROWSER_CHROME_HEIGHT),
      });
      tab.view.setVisible(
        getMode() === "browser" &&
          (tab.id === activeTabId || !!side) &&
          !tab.reader &&
          !!tab.contents.getURL(),
      );
    }
  }

  function notifyStateChange() {
    layout();
    if (!shuttingDown && !closingAll && !hostWindow.isDestroyed()) rememberTabs();
    onStateChange();
  }

  /**
   * 只发状态，不重排视图。
   *
   * 采集完要知道「这一页认下了哪些能力、访问记在哪条记录」，但那不需要改视图的
   * 几何——重排会让合成器重建帧，落在旧帧上的输入事件会被丢掉（合成帧是新的，
   * 输入路由还拿着旧的）。
   */
  function publishState() {
    onStateChange();
  }

  function titleFor(tab) {
    if (tab.pdf && tab.contents.getURL() === tab.pdf.url) return tab.pdf.name;
    if (tab.deferredUrl) return tab.deferredTitle || new URL(tab.deferredUrl).hostname;
    const url = tab.contents.getURL();
    if (!url) return "New tab";
    const title = tab.contents.getTitle();
    if (title) return title;
    try {
      return new URL(url).hostname || "New tab";
    } catch {
      return "New tab";
    }
  }

  function getState() {
    return {
      activeTabId,
      split: currentSplit(),
      splits: splits.all,
      preferences,
      profileId: profileId(),
      tabs: Array.from(tabs.values(), (tab) => {
        const available = !tab.contents.isDestroyed();
        return {
          id: tab.id,
          title: available ? titleFor(tab) : "New tab",
          url: available ? tab.deferredUrl || tab.contents.getURL() : "",
          isLoading: available ? tab.contents.isLoading() : false,
          pinned: !!tab.pinned,
          group: tab.group,
          folded: !!tab.folded,
          sleeping: !!tab.deferredUrl,
          pdf: !!tab.pdf && available && tab.contents.getURL() === tab.pdf.url,
          reader: tab.id === activeTabId ? tab.reader || undefined : undefined,
          muted: !!tab.muted,
          audible: available && tab.contents.isCurrentlyAudible(),
          zoom: available ? Math.round(tab.contents.getZoomFactor() * 100) : 100,
          find: tab.find,
          canGoBack: available ? tab.contents.navigationHistory.canGoBack() : false,
          canGoForward: available ? tab.contents.navigationHistory.canGoForward() : false,
          error: tab.loadError,
          // 这一页认下的包调用了哪些能力（评分等）；工具栏据此给不给评分控件。
          capabilities: tab.capabilityIds || [],
          packageName: tab.packageName || "",
          playbackState: tab.playbackState || "",
          recordId: tab.lastRecordId || null,
          rating: tab.rating || 0,
          // 打完分做什么：stay / close / back（包的评分能力配的）。
          ratingAfter: (tab.ratingOptions && tab.ratingOptions.afterRate) || "stay",
        };
      }),
    };
  }

  function handleDestroyed(tab) {
    if (tabs.get(tab.id) !== tab) return;
    const ids = Array.from(tabs.keys());
    const index = ids.indexOf(tab.id);
    const wasActive = activeTabId === tab.id;
    const pair = splits.remove(tab.id);
    const peer = pair ? (pair.left === tab.id ? pair.right : pair.left) : 0;
    const nextId = wasActive ? peer || ids[index + 1] || ids[index - 1] || 0 : activeTabId;
    if (tab.closing && !tab.sleeping && !closingAll && !shuttingDown)
      controls.rememberClosed(tab, index);
    tabs.delete(tab.id);
    stopReading(tab);
    mediaTabs.delete(tab.mediaKey);
    if (!hostWindow.isDestroyed()) hostWindow.contentView.removeChildView(tab.view);
    tab.captureGeneration++;
    tab.takeoverGeneration++;
    cancelMediaDetection(tab, new Error("媒体检测已取消：标签页已关闭"));
    if (wasActive) activeTabId = nextId;
    if (shuttingDown || closingAll || hostWindow.isDestroyed()) return;
    if (tab.sleeping) {
      const replacement = createTab();
      applyTabFlags(replacement, tab);
      replacement.deferredUrl = tab.sleeping.url;
      replacement.deferredTitle = tab.sleeping.title;
      ids[index] = replacement.id;
      if (pair)
        splits.pair(
          pair.left === tab.id ? replacement.id : pair.left,
          pair.right === tab.id ? replacement.id : pair.right,
          pair.ratio,
        );
      const ordered = ids.map((id) => tabs.get(id));
      tabs.clear();
      for (const item of ordered) tabs.set(item.id, item);
      if (wasActive) activeTabId = replacement.id;
    }
    if (!tabs.size) {
      activeTabId = createTab().id;
    }
    if (wasActive) {
      const next = activeTab();
      loadVisible();
      if (next && getMode() === "browser") {
        const target = next.contents.getURL() ? next.contents : hostWindow.webContents;
        target.focus();
      }
    }
    notifyStateChange();
  }

  function pagePreferences() {
    const preload = sitePreloadPath();
    return {
      partition: currentPartition(),
      sandbox: true,
      plugins: true,
      contextIsolation: true,
      ...(preload ? { preload } : {}),
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    };
  }

  function createTab(popup = {}) {
    if (!hostWindow || hostWindow.isDestroyed()) throw new Error("应用窗口已关闭");
    const view = new WebContentsView({
      ...popup,
      webPreferences: { ...popup.webPreferences, ...pagePreferences() },
    });
    const contents = view.webContents;
    contents.on("before-input-event", onBrowserKey);
    const tab = {
      id: contents.id,
      lastActive: Date.now(),
      popup: !!popup.webContents,
      view,
      contents,
      mediaKey: randomUUID(),
      loadError: "",
      captureGeneration: 0,
      takeoverGeneration: 0,
      pendingMedia: null,
      lastRecordId: null,
      rating: 0,
      ratingOptions: null,
      capabilityIds: [],
    };
    tabs.set(tab.id, tab);
    contents.on("focus", () => {
      if (closingAll || shuttingDown || tab.closing || !isLive(tab) || getMode() !== "browser")
        return;
      if (tab.id !== activeTabId && splitSide(currentSplit(), tab.id)) {
        // Chromium 同时唤醒两侧时会把焦点交给仍然隐藏的空视图。
        // 只接受可见网页的焦点，保留用户选择的那一侧。
        if (!contents.getURL() || !view.getVisible()) {
          queueMicrotask(() => {
            if (
              !closingAll &&
              !shuttingDown &&
              isLive(tab) &&
              contents.isFocused() &&
              getMode() === "browser" &&
              splitSide(currentSplit(), tab.id) &&
              activeTabId !== tab.id
            )
              activeTab()?.contents.focus();
          });
          return;
        }
        activeTabId = tab.id;
        notifyStateChange();
      }
    });
    contents.on("did-start-navigation", (_event, _url, inPlace, main) => {
      if (!main) return;
      stopReading(tab);
      if (!inPlace) tab.playing = false;
    });
    // 导航开始到提交期间仍可能对旧文档发起阅读请求。
    contents.on("did-navigate", () => stopReading(tab));
    contents.on("render-process-gone", () => stopReading(tab));
    contents.on("media-started-playing", () => {
      tab.playing = true;
    });
    contents.on("media-paused", () => {
      tab.playing = false;
    });
    contents.ipc.on("site:player-enabled", (event) => {
      const frame = event.senderFrame;
      const pkg =
        frame && isLive(tab) && frame === contents.mainFrame && isWebAddress(frame.url)
          ? sitePackage(frame.url, getAdapters())
          : null;
      event.returnValue = !!pkg?.capabilities?.some((call) => call.id === "playerTakeover");
    });
    mediaTabs.set(tab.mediaKey, tab);
    hostWindow.contentView.addChildView(view);

    contents.on("will-prevent-unload", (event) => {
      if (!isLive(tab) || hostWindow.isDestroyed()) return;
      if (tab.sleeping) {
        tab.sleeping = null;
        tab.finishClose?.(false);
        return;
      }
      const url = contents.getURL();
      const leave = dialog.showMessageBoxSync(hostWindow, {
        type: "warning",
        message: "离开此页面？",
        detail: `${isWebAddress(url) ? new URL(url).origin : "此页面"} 上的更改可能尚未保存。`,
        buttons: ["留在此页", "离开"],
        defaultId: 0,
        cancelId: 0,
      });
      // Electron 在此事件上 preventDefault 表示忽略页面阻止离开的请求。
      if (leave === 1) event.preventDefault();
      else {
        tab.finishClose?.(false);
        tab.requestedUrl = url;
        notifyStateChange();
      }
    });

    function createLinkedTab(options) {
      const linked = createTab(options);
      if (tab.group) {
        linked.group = tab.group;
        arrangeTabs(tabs);
      }
      return linked;
    }
    // 由 Chromium 保留 opener、POST 请求体和回调关系，外壳只接管显示位置。
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (closingAll || !isLive(tab) || (!isWebAddress(url) && url !== "about:blank"))
        return { action: "deny" };
      return {
        action: "allow",
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: pagePreferences() },
        createWindow(options) {
          const linked = createLinkedTab(options);
          linked.popup = true;
          if (disposition !== "background-tab") activeTabId = linked.id;
          notifyStateChange();
          return linked.contents;
        },
      };
    });
    const suppressMenu = bindGestures(
      contents,
      () =>
        isLive(tab) && tab === activeTab() && getMode() === "browser" && !tab.reader
          ? preferences
          : null,
      (action) => hostWindow.webContents.send("browser:shortcut", action),
    );
    contents.on("context-menu", (_event, params) => {
      if (suppressMenu()) return;
      if (!isWebAddress(params.linkURL)) return;
      const origin = contents.getURL();
      const generation = tab.readerGeneration;
      const openLink = (beside) => {
        if (
          closingAll ||
          shuttingDown ||
          !isLive(tab) ||
          tab.closing ||
          origin !== contents.getURL() ||
          generation !== tab.readerGeneration
        )
          return;
        if (beside && (tab !== activeTab() || tab.reader || getMode() !== "browser")) return;
        const linkedTab = createLinkedTab();
        if (beside) splits.pair(tab.id, linkedTab.id);
        openInTab(linkedTab, params.linkURL);
        notifyStateChange();
      };
      const menu = Menu.buildFromTemplate([
        { label: "在新标签页中打开链接", click: () => openLink(false) },
        { label: "在右侧分屏打开链接", click: () => openLink(true) },
      ]);
      menu.popup({ window: hostWindow });
    });
    controls.bind(tab);
    bindNavigation(tab);
    contents.once("destroyed", () => {
      handleDestroyed(tab);
      tab.finishClose?.(true);
    });
    return tab;
  }

  function newTab() {
    if (closingAll || shuttingDown) return getState();
    const tab = createTab();
    activeTabId = tab.id;
    hostWindow.focus();
    if (getMode() === "browser") tab.contents.focus();
    notifyStateChange();
    return getState();
  }

  function activateTab(tabId) {
    const tab = tabs.get(tabId);
    if (!tab || tab.contents.isDestroyed()) throw new Error("标签页不存在");
    activeTabId = tabId;
    loadVisible();
    hostWindow.focus();
    if (getMode() === "browser") tab.contents.focus();
    notifyStateChange();
    return getState();
  }

  function requestClose(tab) {
    if (!isLive(tab)) return Promise.resolve(true);
    if (tab.closing) return tab.closing;
    const closing = new Promise((resolve) => {
      tab.finishClose = (closed) => {
        tab.closing = null;
        tab.finishClose = null;
        resolve(closed);
      };
    });
    tab.closing = closing;
    tab.contents.close({ waitForBeforeUnload: true });
    return closing;
  }

  async function closeTab(tabId) {
    const tab = tabs.get(tabId);
    if (tab && !closingAll) await requestClose(tab);
    return getState();
  }

  // 切换和退出共用原生 beforeunload。优先询问当前页，用户取消时保留阻止离开的文档。
  async function closeSession() {
    if (closingAll || shuttingDown) return false;
    rememberTabs();
    const previous = Array.from(tabs.values());
    const urls = previous.map(
      (tab) => tab.deferredUrl || tab.requestedUrl || tab.contents.getURL(),
    );
    const pairs = indexSplits(
      splits.all,
      previous.map((tab) => tab.id),
    );
    closingAll = true;
    try {
      const ordered = [activeTab(), ...previous.filter((tab) => tab.id !== activeTabId)];
      for (const tab of ordered) {
        if (!tab || (await requestClose(tab))) continue;
        // 先前已同意关闭的标签按原顺序延迟恢复，不重载仍有未保存内容的页面。
        const restored = previous.map((item, i) => {
          if (isLive(item)) return item;
          const replacement = createTab();
          applyTabFlags(replacement, item);
          if (isWebAddress(urls[i])) replacement.deferredUrl = urls[i];
          return replacement;
        });
        tabs.clear();
        for (const item of restored) tabs.set(item.id, item);
        activeTabId = tab.id;
        splits.clear();
        splits.restore(
          pairs,
          restored.map((item) => (item.deferredUrl || item.contents.getURL() ? item : undefined)),
        );
        loadVisible();
        notifyStateChange();
        return false;
      }
      return true;
    } finally {
      closingAll = false;
    }
  }

  async function sleepTab(tab) {
    const eligible = () =>
      !closingAll &&
      !shuttingDown &&
      isLive(tab) &&
      !splitSide(currentSplit(), tab.id) &&
      eligibleForSleep(tab, activeTab(), currentPermissions().list());
    if (!eligible()) return false;
    const generation = tab.captureGeneration;
    const url = tab.contents.getURL();
    if (
      !(await canRelease(tab.contents)) ||
      !eligible() ||
      generation !== tab.captureGeneration ||
      url !== tab.contents.getURL()
    )
      return false;
    tab.sleeping = { url, title: titleFor(tab) };
    return requestClose(tab);
  }
  let sweeping = false;
  async function sleepOthers(minutes) {
    if (sweeping) return;
    sweeping = true;
    try {
      const cutoff = Date.now() - minutes * 60000;
      for (const tab of [...tabs.values()]) {
        if (tab.lastActive <= cutoff) await sleepTab(tab);
      }
    } finally {
      sweeping = false;
    }
  }
  const sleepTimer = setInterval(() => {
    if (preferences.sleepMinutes) sleepOthers(preferences.sleepMinutes).catch(() => {});
  }, 60000);
  sleepTimer.unref();
  hostWindow.once("closed", () => clearInterval(sleepTimer));
  restoreTabs();
  layout();

  function checkProfile(id) {
    if (id !== profileId() || closingAll || shuttingDown) throw new Error("当前用户已切换，请重试");
  }

  // 在同一次主进程调用里选择目标并加载，避免新建标签和导航之间焦点变化。
  function openResult(profile, id, url, target) {
    checkProfile(profile);
    const source = activeTab();
    if (
      privateWindow ||
      !source ||
      source.id !== id ||
      !isLive(source) ||
      source.closing ||
      getMode() !== "settings"
    )
      throw new Error("当前标签已切换，请重新选择");
    if (!canSavePage(url)) throw new Error("请选择 HTTP 或 HTTPS 网页");
    if (target === "current") return openInTab(source, url);
    if (
      target === "split" &&
      (source.reader ||
        (!source.deferredUrl && !isWebAddress(source.contents.getURL()) && !source.pdf))
    )
      throw new Error("请先打开网页并退出阅读模式");
    const next = createTab();
    if (target === "split") splits.pair(source.id, next.id);
    openInTab(next, url);
    activateTab(next.id);
  }

  return {
    open,
    openForMedia,
    getState,
    newTab,
    openResult,
    activateTab,
    closeTab,
    collections: workspace.list,
    async readingSnapshot(profile, tabId, url) {
      checkProfile(profile);
      const tab = activeTab();
      if (privateWindow || !tab || tab.id !== tabId) throw new Error("请重新选择当前网页");
      return readingSnapshot(
        tab,
        url,
        () =>
          !closingAll &&
          !shuttingDown &&
          profileId() === profile &&
          getMode() === "browser" &&
          activeTab() === tab &&
          isLive(tab) &&
          !tab.closing,
      );
    },
    importCollections: workspace.importCollections,
    organizeTabs: workspace.organize,
    downloadInfo,
    controlDownload,
    tabMemory(id) {
      checkProfile(id);
      const metrics = new Map(
        app.getAppMetrics().map((row) => [row.pid, row.memory.workingSetSize]),
      );
      return Array.from(tabs.values())
        .filter(isLive)
        .map((tab) => {
          const pid = tab.contents.getOSProcessId();
          return {
            id: tab.id,
            pid,
            workingSetKb: metrics.get(pid) || 0,
            canSleep:
              !splitSide(currentSplit(), tab.id) &&
              eligibleForSleep(tab, activeTab(), currentPermissions().list()),
          };
        });
    },
    get preferences() {
      return preferences;
    },
    setPreferences(id, value) {
      checkProfile(id);
      write("preferences", value);
      preferences = value;
      publishState();
    },
    async tabCommand(id, command) {
      const tab = tabs.get(id);
      if (!tab || !isLive(tab) || closingAll || shuttingDown) return false;
      if (command.type === "split") {
        const currentTab = activeTab();
        const ready = (t) =>
          t &&
          !t.reader &&
          !t.closing &&
          (t.deferredUrl ||
            isWebAddress(t.contents.getURL()) ||
            t.pdf?.url === t.contents.getURL());
        if (tab === currentTab || !ready(tab) || !ready(currentTab))
          throw new Error("请先打开两个网页并退出阅读模式");
        splits.pair(activeTabId, id);
        loadDeferred(tab);
        notifyStateChange();
        return true;
      }
      if (["exitSplit", "resizeSplit", "swapSplit"].includes(command.type)) {
        const split = splits.find(id);
        if (!split || (command.type !== "exitSplit" && split !== currentSplit())) return false;
        if (command.type === "exitSplit") splits.remove(id);
        else if (command.type === "swapSplit")
          [split.left, split.right] = [split.right, split.left];
        else split.ratio = command.ratio;
        notifyStateChange();
        return false;
      }
      const reading = ["reader", "closeReader", "translate", "cancelTranslation"].includes(
        command.type,
      );
      const generation = reading ? tab.readerGeneration : tab.captureGeneration;
      const current = () =>
        !closingAll &&
        !shuttingDown &&
        isLive(tab) &&
        tab === activeTab() &&
        generation === (reading ? tab.readerGeneration : tab.captureGeneration);
      if (command.type === "openPdf" && current()) {
        const result = await openPdf(hostWindow, dialog, current, createTab, activateTab);
        return result && activeTab()?.pdf?.url === result;
      }
      if (command.type === "print" || command.type === "savePdf") {
        await printPage(hostWindow, dialog, tab.contents, command.type === "savePdf", current);
        return false;
      }
      if (reading) {
        await reader(tab, command);
        return command.type === "reader" && current() && !!tab.reader && getMode() !== "browser";
      }
      if (command.type === "sleep") {
        if (!(await sleepTab(tab))) throw new Error("此标签正在使用或含有未保存内容，无法休眠");
        return false;
      }
      if (command.type === "sleepOthers") {
        await sleepOthers(0);
        return false;
      }
      return controls.command(id, command);
    },
    canReopen: controls.canReopen,
    action,
    layout,
    ...createPageInteraction({ activeTab, titleFor }),
    fetchMedia: (url, options) => proxyFor(currentPartition()).fetchMedia(url, options),
    mediaFetcher: () => proxyFor(currentPartition()).fetchMedia,
    applyProxy,
    async prepareToClose() {
      if (!(await closeSession())) return false;
      shuttingDown = true;
      return true;
    },
    repaintLinkStatuses,
    history: () => read("history", []),
    permissions(id) {
      checkProfile(id);
      return currentPermissions().list();
    },
    resetPermission(id, origin, permission) {
      checkProfile(id);
      currentPermissions().reset(origin, permission);
    },
    async clearBrowserData(id, kind, hours, origin) {
      checkProfile(id);
      if (origin && (!isWebAddress(origin) || new URL(origin).origin !== origin))
        throw new Error("请输入完整的 HTTP 或 HTTPS 来源");
      if (kind === "history") {
        const cutoff = Date.now() - hours * 3600000;
        controls.clearClosed(origin, hours ? cutoff : 0);
        write(
          "history",
          read("history", []).filter(
            (row) =>
              (hours && row.timestamp < cutoff) || (origin && new URL(row.url).origin !== origin),
          ),
          id,
        );
        return;
      }
      const session = sessionFor(currentPartition());
      if (kind === "cache") {
        if (origin) await session.clearData({ origins: [origin], dataTypes: ["cache"] });
        else await session.clearCache();
      }
      if (kind === "siteData") {
        await session.clearData({
          ...(origin ? { origins: [origin], originMatchingMode: "origin-in-all-contexts" } : {}),
          dataTypes: [
            "cookies",
            "fileSystems",
            "indexedDB",
            "localStorage",
            "serviceWorkers",
            "webSQL",
            "backgroundFetch",
          ],
        });
      }
    },
    continueWatching,
    /**
     * 重载增强页面，让停用后的页面 DOM 和媒体请求都恢复原样。
     */
    refresh() {
      for (const tab of tabs.values()) {
        if (!isLive(tab) || !isWebAddress(tab.contents.getURL())) continue;
        const wasEnhanced = tab.capabilityIds.length > 0;
        const willBeEnhanced = matchBySites(tab.contents.getURL(), getAdapters())?.format === "ata";
        if (!wasEnhanced && !willBeEnhanced) continue;
        tab.captureGeneration++;
        tab.takeoverGeneration++;
        resetPageState(tab);
        tab.contents.reload();
      }
      publishState();
    },
    get session() {
      return sessionFor(currentPartition());
    },
    /**
     * 保存旧 Profile 的标签页地址，并在新 Profile 的独立 Session 中恢复标签页。
     */
    async switchProfile(selectProfile) {
      if (!(await closeSession())) return getState();
      controls.clearClosed();
      selectProfile();
      preferences = loadPreferences(read("preferences", null));
      // 新 Profile 的 session 与媒体代理要先就位，再开标签页。
      proxyFor(currentPartition());
      applyProxy();
      restoreTabs();
      layout();
      notifyStateChange();
      return getState();
    },
    get view() {
      const tab = activeTab();
      return tab ? tab.view : null;
    },
    get webContents() {
      const tab = activeTab();
      return tab ? tab.contents : null;
    },
  };
}
module.exports = { createBrowser, PARTITION, BROWSER_CHROME_HEIGHT };
