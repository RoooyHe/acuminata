// 工作区：左侧导航 + 右侧面板。浏览器模式下整个工作区是隐藏的（设置在标签页栏里）。
//
// 面板全部挂载（用 .active 切显示），与旧的实现一致——冒烟测试会直接问
// #history 的 class 与 #candidatesContainer 的内容。

import { useBrowser, useUi } from "../store";
import * as S from "../styles";
import { cn } from "cn";
import { WorksPanel } from "../panels/works";
import { HistoryPanel } from "../panels/history";
import { BrowserHistoryPanel } from "../panels/browser-history";
import { TabManager } from "../features/browser/TabManager";
import { QuickFind } from "../features/browser/QuickFind";
import { ReadingPanel } from "../features/reading/ReadingPanel";
import { DataCenter } from "../panels/data-center";
import { WorkspaceNav } from "./WorkspaceNav";
import { RatingsPanel } from "../panels/ratings";
import { CandidatesPanel } from "../panels/candidates";
import { OverviewPanel } from "../panels/overview";
import { AgentPanel } from "../panels/agent";
import { SettingsPanel } from "../panels/settings";
import { DownloadsPanel } from "../panels/downloads";
import { BookmarksPanel } from "../panels/bookmarks";

export function Workspace() {
  const mode = useBrowser((s) => s.mode);
  const panel = useUi((s) => s.panel);

  return (
    <div id="agentWorkspace" className={S.workspace} hidden={mode !== "settings"}>
      <WorkspaceNav panel={panel} visible={mode === "settings"} />
      <main
        className={cn(
          S.mainContent,
          (panel === "settings" || panel === "bookmarks") && "overflow-clip",
        )}
      >
        {panel === "quick" && mode === "settings" && (
          <div id="quick" className={cn(S.tabPanel, S.tabPanelActive)}>
            <QuickFind />
          </div>
        )}
        <div id="reading" className={cn(S.tabPanel, panel === "reading" && S.tabPanelActive)}>
          <ReadingPanel active={mode === "settings" && panel === "reading"} />
        </div>
        <div id="tabs" className={cn(S.tabPanel, panel === "tabs" && S.tabPanelActive)}>
          <TabManager active={mode === "settings" && panel === "tabs"} />
        </div>
        <div id="works" className={cn(S.tabPanel, panel === "works" && S.tabPanelActive)}>
          <WorksPanel active={panel === "works"} />
        </div>
        <div
          id="browser-history"
          className={cn(S.tabPanel, panel === "browser-history" && S.tabPanelActive)}
        >
          <BrowserHistoryPanel active={mode === "settings" && panel === "browser-history"} />
        </div>
        <div id="history" className={cn(S.tabPanel, panel === "history" && S.tabPanelActive)}>
          <HistoryPanel active={panel === "history"} />
        </div>
        <div id="ratings" className={cn(S.tabPanel, panel === "ratings" && S.tabPanelActive)}>
          <RatingsPanel active={panel === "ratings"} />
        </div>
        {panel === "center" && (
          <div id="center" className={cn(S.tabPanel, S.tabPanelActive)}>
            <DataCenter />
          </div>
        )}
        <div id="candidates" className={cn(S.tabPanel, panel === "candidates" && S.tabPanelActive)}>
          <CandidatesPanel />
        </div>
        <div id="overview" className={cn(S.tabPanel, panel === "overview" && S.tabPanelActive)}>
          <OverviewPanel />
        </div>
        <div id="ai-agent" className={cn(S.tabPanel, panel === "ai-agent" && S.tabPanelActive)}>
          <AgentPanel />
        </div>
        <div id="downloads" className={cn(S.tabPanel, panel === "downloads" && S.tabPanelActive)}>
          <DownloadsPanel active={panel === "downloads"} />
        </div>
        <div
          id="bookmarks"
          className={cn(S.tabPanel, S.fixedHeaderPanel, panel === "bookmarks" && S.tabPanelActive)}
        >
          <BookmarksPanel active={panel === "bookmarks"} />
        </div>
        <div
          id="settings"
          className={cn(S.tabPanel, S.fixedHeaderPanel, panel === "settings" && S.tabPanelActive)}
        >
          <SettingsPanel active={mode === "settings" && panel === "settings"} />
        </div>
      </main>
    </div>
  );
}

/** 提示条。 */
export function Toast() {
  const toast = useUi((s) => s.toast);
  return (
    <div role="status" id="toast" className={cn(S.toast, toast && S.toastShown)}>
      {toast?.text || ""}
    </div>
  );
}
