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

if (!ratingOverlay)
  api.onUpdate((data: any) => {
    const invalidate = invalidateQueries;
    const notify = useUi.getState().notify;
    if (
      data.type === "recordAdded" ||
      data.type === "recordUpdated" ||
      data.type === "recordsCleared"
    ) {
      invalidateQueries([["catalog"], ["works"], ["records"], ["unattributed"], ["stats"], ["health"]]);
    } else if (data.type === "bookmarksUpdated") {
      invalidateQueries([["bookmarks"]]);
    } else if (data.type === "downloadsUpdated") {
      invalidateQueries([["downloads"]]);
    } else if (data.type === "profilesUpdated") {
      invalidateQueries([["profiles"],["catalog"]]);
    } else if (data.type === "clashUpdated") {
      invalidateQueries([["clash"]]);
    } else if (data.type === "adapterPackagesUpdated") {
      invalidate([["catalog"], ["adapterPackages"], ["watchlist"], ["continueWatching"]]);
    } else if (data.type === "browserHistoryUpdated") {
      invalidate([["browserHistory"], ["browserHistoryPanel"]]);
    } else if (data.type === "playbackUpdated") {
      invalidate([["catalog"], ["continueWatching"]]);
    } else if (data.type === "adapterHealthUpdated") {
      invalidateQueries([["health"]]);
    } else if (data.type === "catalogUpdated" || data.type === "candidatesUpdated") {
      invalidateQueries([["catalog"], ["candidates"],["catalog-insights"],["metadata"]]);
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
    if (key === "l") {
      const address = document.querySelector<HTMLInputElement>("#browserAddress");
      address?.focus();
      address?.select();
    } else if (key === "t") {
      fire(api.newBrowserTab());
    } else if (key === "w") {
      if (activeTabId) fire(api.closeBrowserTab(activeTabId));
    } else if (key === "h" || key === "j") {
      useUi.getState().setPanel(key === "h" ? "browser-history" : "downloads");
      fire(api.setBrowserMode("settings"));
    } else if (tabs.length) {
      const index = tabs.findIndex((tab) => tab.id === activeTabId);
      const offset = key === "previous" ? -1 : 1;
      fire(api.activateBrowserTab(tabs[(index + offset + tabs.length) % tabs.length].id));
    }
  });
}

function App() {
  useBrowserStateFeed();
  // 就绪标记：界面是 React 渲染的，DOM 在首次提交之后才有。
  // 自动化（冒烟测试）据此等界面，而不是假设 DOM 一开始就在。
  useEffect(() => {
    document.body.dataset.appReady = "1";
  }, []);
  return (
    <>
      <BrowserChrome />
      <NewTabPage />
      <Workspace />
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
