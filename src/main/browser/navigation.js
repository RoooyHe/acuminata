const { normalizeAddress, isWebAddress } = require("./address");
function resetPageState(tab) {
  tab.exportMedia = null;
  tab.lastRecordId = null;
  tab.workId = null;
  tab.rating = 0;
  tab.ratingOptions = null;
  tab.capabilityIds = [];
  tab.packageName = "";
  tab.playbackState = "";
}

function createNavigation({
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
}) {
  function openInTab(tab, address, restoring = false) {
    const url = normalizeAddress(address);
    if (!isLive(tab)) throw new Error("标签页不存在");
    cancelMediaDetection(tab, new Error("媒体检测已取消：导航已被替换"));
    tab.takeoverGeneration++;
    tab.requestedUrl = url;
    tab.restoring = restoring;
    hostWindow.focus();
    const loading = tab.contents.loadURL(url);
    if (loading && loading.catch) loading.catch(() => {});
    layout();
    return true;
  }

  function startPageWork(tab, restoring = false) {
    capture(tab, restoring)
      // 采集完才知道这一页认下了哪些能力、访问记在哪条记录上，因此重新发一次状态。
      .then(() => publishState())
      .catch((e) => console.error("[Browser] capture failed:", e));
    paintLinkStatuses(tab).catch((e) => console.error("[Browser] link status failed:", e));
    takeover(tab).catch((e) => console.error("[Browser] native takeover failed:", e));
  }

  function bindNavigation(tab) {
    const { contents } = tab;
    const denyNonWebNavigation = (event, url, _isInPlace, isMainFrame) => {
      if (isMainFrame && !isWebAddress(url)) event.preventDefault();
    };
    contents.on("will-navigate", denyNonWebNavigation);
    contents.on("will-redirect", denyNonWebNavigation);
    contents.on("did-start-navigation", (_event, _url, _isInPlace, isMainFrame) => {
      if (!isMainFrame || !isLive(tab)) return;
      if (_isInPlace) return;
      tab.loadError = "";
      tab.requestedUrl = _url;
      resetPageState(tab);
      tab.captureGeneration++;
      tab.takeoverGeneration++;
      notifyStateChange();
    });
    contents.on("did-navigate", () => {
      tab.requestedUrl = contents.getURL();
      if (isLive(tab)) notifyStateChange();
    });
    contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
      if (!isMainFrame || !isLive(tab)) return;
      tab.requestedUrl = contents.getURL();
      if (tab.restoring) return;
      resetPageState(tab);
      rememberPage(tab);
      notifyStateChange();
      startPageWork(tab);
      hideAds(tab).catch((e) => console.error("[Browser] hide ads failed:", e));
    });
    contents.on("page-title-updated", () => {
      if (isLive(tab)) notifyStateChange();
    });
    contents.on("did-start-loading", () => {
      if (isLive(tab)) notifyStateChange();
    });
    contents.on("dom-ready", () => {
      if (!isLive(tab)) return;
      hideAds(tab).catch((e) => console.error("[Browser] hide ads failed:", e));
    });
    contents.on("did-stop-loading", () => {
      if (isLive(tab)) notifyStateChange();
    });
    contents.on("did-finish-load", () => {
      if (!isLive(tab)) return;
      const restoring = tab.restoring;
      tab.restoring = false;
      if (!restoring) rememberPage(tab);
      notifyStateChange();
      startPageWork(tab, restoring);
    });
    contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame || !isLive(tab)) return;
      tab.takeoverGeneration++;
      cancelMediaDetection(tab, new Error(`媒体页面载入失败 ${code} ${description}`));
      if (code !== -3) {
        tab.restoring = false;
        tab.loadError = `${code} ${description}`;
      }
      notifyStateChange();
    });
    contents.on("render-process-gone", () => {
      if (!isLive(tab)) return;
      tab.captureGeneration++;
      tab.takeoverGeneration++;
      cancelMediaDetection(tab, new Error("页面进程已退出"));
      resetPageState(tab);
      tab.loadError = "页面进程已退出，请刷新重试";
      notifyStateChange();
    });
  }
  function open(address) {
    const tab = activeTab();
    if (!tab) throw new Error("标签页不存在");
    return openInTab(tab, address);
  }

  function action(action) {
    const tab = activeTab();
    if (!tab) return getState();
    if (action === "back" && tab.contents.navigationHistory.canGoBack()) {
      tab.contents.navigationHistory.goBack();
    } else if (action === "forward" && tab.contents.navigationHistory.canGoForward()) {
      tab.contents.navigationHistory.goForward();
    } else if (action === "reload") {
      if (tab.contents.isCrashed() && isWebAddress(tab.requestedUrl)) {
        openInTab(tab, tab.requestedUrl, true);
      } else {
        tab.contents.reload();
      }
    }
    return getState();
  }
  return { open, openInTab, action, bindNavigation };
}
module.exports = { createNavigation, resetPageState };
