// 渲染层的入口：React 根 + QueryClient + 全局样式。
//
// 浏览器状态（标签页、模式）来自主进程的推送，界面数据走 TanStack Query。
// 见 docs/adr/0018-modern-toolchain.md（第二波）。

import { StrictMode, useEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import "./styles.css";
import { RatingOverlay } from "./components/rating-overlay";
import { BrowserChrome } from "./components/chrome";
import { Reader } from "./features/browser/PageTools";
import { NewTabPage } from "./components/newtab";
import { Toast, Workspace } from "./components/workspace";
import { useBrowser, useBrowserStateFeed, useUi } from "./store";
import { api, fire, invalidateQueries } from "./api";
import { queryClient } from "./query-client";

/**
 * 一次访问的广播：统计、作品列表、历史、未归类跟着更新。
 * 以前是就地改那几行，现在按查询键作废（TanStack Query 的做法）。
 *
 * 订阅放在模块层（不是 effect 里）：主进程在 did-finish-load 时就可能发第一条
 * 广播（库损坏、落盘失败），那时组件还没挂上。
 */
const ratingOverlay = new URLSearchParams(location.search).has("rating-overlay");
const privateWindow = new URLSearchParams(location.search).has("private");

if (!ratingOverlay && !privateWindow)
  api.onUpdate((data: any) => {
    const invalidate = invalidateQueries;
    const notify = useUi.getState().notify;
    if (
      data.type === "recordAdded" ||
      data.type === "recordUpdated" ||
      data.type === "recordsCleared"
    ) {
      invalidateQueries([
        ["catalog"],
        ["works"],
        ["records"],
        ["unattributed"],
        ["stats"],
        ["health"],
      ]);
    } else if (data.type === "bookmarksUpdated") {
      invalidateQueries([["bookmarks"]]);
    } else if (data.type === "readingListUpdated") {
      invalidateQueries([["readingList"]]);
      if (!data.progressOnly)
        invalidateQueries([data.id ? ["readingArticle", data.id] : ["readingArticle"]]);
    } else if (data.type === "tabCollectionsUpdated") {
      invalidateQueries([["tabCollections"]]);
    } else if (data.type === "downloadsUpdated") {
      invalidateQueries([["downloads"]]);
    } else if (data.type === "profilesUpdated") {
      invalidateQueries([["profiles"], ["catalog"]]);
    } else if (data.type === "clashUpdated") {
      invalidateQueries([["clash"]]);
    } else if (data.type === "adapterPackagesUpdated") {
      invalidate([["catalog"], ["adapterPackages"], ["watchlist"], ["continueWatching"]]);
    } else if (data.type === "passwordsUpdated") {
      invalidate([["logins"]]);
    } else if (data.type === "desktopUpdated") {
      invalidate([["desktop"]]);
    } else if (data.type === "sitePermissionsUpdated") {
      invalidate([["sitePermissions"]]);
    } else if (data.type === "browserHistoryUpdated") {
      invalidate([["browserHistory"], ["browserHistoryPanel"]]);
    } else if (data.type === "playbackUpdated") {
      invalidate([["catalog"], ["continueWatching"]]);
    } else if (data.type === "adapterHealthUpdated") {
      invalidateQueries([["health"]]);
    } else if (data.type === "catalogUpdated" || data.type === "candidatesUpdated") {
      invalidateQueries([["catalog"], ["candidates"], ["catalog-insights"], ["metadata"]]);
    } else if (data.type === "recommendationsUpdated") {
      invalidateQueries([["recommendations"]]);
    } else if (data.type === "agentPendingUpdated") {
      invalidateQueries([["agent", "pending"]]);
    } else if (data.type === "databaseRecovered") {
      notify(
        data.pendingSave
          ? "上次没能落盘，历史已从临时文件恢复"
          : data.backupPath
            ? `数据库文件损坏，已挪到 ${data.backupPath}`
            : "数据库文件损坏，已改用空库",
        "error",
      );
    } else if (data.type === "databaseSaveFailed") {
      notify(`数据库没能落盘：${data.error || "文件被占住"}`, "error");
    }
  });

if (!ratingOverlay) {
  api.onBrowserShortcut((key) => {
    const { tabs, activeTabId } = useBrowser.getState();
    if (key === "private") {
      if (!privateWindow) fire(api.openPrivateWindow());
      else fire(api.newBrowserTab());
    } else if (key === "quick") {
      if (privateWindow) window.dispatchEvent(new CustomEvent("chrome-focus", { detail: "tabs" }));
      else useUi.getState().openQuick();
    } else if (
      key === "f" &&
      useBrowser.getState().mode === "settings" &&
      useUi.getState().panel === "reading"
    ) {
      if (useUi.getState().readingId) window.dispatchEvent(new Event("reading-find"));
      else {
        const input = document.getElementById("reading-search") as HTMLInputElement | null;
        input?.focus();
        input?.select();
      }
    } else if (key === "l" || key === "tabs" || key === "f") {
      window.dispatchEvent(new CustomEvent("chrome-focus", { detail: key }));
    } else if (key === "reopen" || key === "zoomIn" || key === "zoomOut" || key === "zoomReset") {
      if (activeTabId) fire(api.browserTabCommand(activeTabId, { type: key }));
    } else if (key === "bookmark") {
      if (!privateWindow) document.getElementById("browserBookmark")?.click();
    } else if (key === "back" || key === "forward" || key === "reload") {
      fire(api.browserAction(key));
    } else if (key === "reader" || key === "openPdf" || key === "print" || key === "savePdf") {
      if (activeTabId)
        api.browserTabCommand(activeTabId, { type: key }).catch((error) => {
          if (useBrowser.getState().activeTabId === activeTabId)
            window.dispatchEvent(new CustomEvent("browser-tool-error", { detail: error.message }));
        });
    } else if (key.startsWith("tab-")) {
      const n = Number(key.slice(4));
      const tab = n === 9 ? tabs.at(-1) : tabs[n - 1];
      if (tab) fire(api.activateBrowserTab(tab.id));
    } else if (key === "t") {
      fire(api.newBrowserTab());
    } else if (key === "w") {
      if (activeTabId) fire(api.closeBrowserTab(activeTabId));
    } else if (key === "h" || key === "j" || key === "bookmarks") {
      if (privateWindow) return;
      useUi
        .getState()
        .setPanel(key === "h" ? "browser-history" : key === "j" ? "downloads" : "bookmarks");
      fire(api.setBrowserMode("settings"));
    } else if (tabs.length) {
      const index = tabs.findIndex((tab) => tab.id === activeTabId);
      const offset = key === "previous" ? -1 : 1;
      fire(api.activateBrowserTab(tabs[(index + offset + tabs.length) % tabs.length].id));
    }
  });
}

function PrivateStart() {
  const blank = useBrowser((s) => !s.tabs.find((tab) => tab.id === s.activeTabId)?.url);
  if (!blank) return null;
  return (
    <main className="mx-auto max-w-lg px-8 pt-[15vh] space-y-4">
      <h1 className="text-2xl tracking-tight">隐私浏览</h1>
      <p className="text-sm leading-snug text-silver">
        在地址栏搜索或输入网址。此窗口不保存网页历史、作品访问和下载记录，也不启用站点增强或 Agent。
      </p>
      <p className="text-sm leading-snug text-muted-foreground">
        关闭整个隐私窗口后清除临时登录和站点数据。下载到电脑的文件仍会保留。网站和网络服务商仍可能看到你的活动。
      </p>
    </main>
  );
}

function App() {
  useBrowserStateFeed();
  const profileId = useBrowser((state) => state.profileId);
  // 就绪标记：界面是 React 渲染的，DOM 在首次提交之后才有。
  // 自动化（冒烟测试）据此等界面，而不是假设 DOM 一开始就在。
  useEffect(() => {
    document.body.dataset.appReady = "1";
  }, []);
  return (
    <>
      <BrowserChrome key={profileId} privateWindow={privateWindow} />
      <Reader key={"reader-" + profileId} privateWindow={privateWindow} />
      {privateWindow ? (
        <PrivateStart />
      ) : (
        <>
          <NewTabPage key={"start-" + profileId} />
          <Workspace key={"workspace-" + profileId} />
        </>
      )}
      <Toast />
    </>
  );
}

const root = document.getElementById("root");
if (root && ratingOverlay) {
  document.body.classList.remove("bg-background");
  const overlayRoot = createRoot(root);
  flushSync(() => overlayRoot.render(<RatingOverlay />));
} else if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
}
