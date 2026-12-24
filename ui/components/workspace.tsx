// 工作区：左侧导航 + 右侧面板。浏览器模式下整个工作区是隐藏的（设置在标签页栏里）。
//
// 面板全部挂载（用 .active 切显示），与旧的实现一致——冒烟测试会直接问
// #history 的 class 与 #candidatesContainer 的内容。

import { useBrowser, useUi, type Panel } from "../store";
import * as S from "../styles";
import { cn } from "cn";
import { WorksPanel } from "../panels/works";
import { HistoryPanel } from "../panels/history";
import { BrowserHistoryPanel } from "../panels/browser-history";
import { DataCenter } from "../panels/data-center";
import {
  Database,
  ArrowLeft,
  Bookmark,
  History,
  Download,
  Library,
  Star,
  Clock,
  Compass,
  ChartNoAxesColumn,
  Sparkles,
  Settings,
} from "lucide-react";
import { api, fire } from "../api";
import { Button } from "./ui/button";
import { RatingsPanel } from "../panels/ratings";
import { CandidatesPanel } from "../panels/candidates";
import { OverviewPanel } from "../panels/overview";
import { AgentPanel } from "../panels/agent";
import { SettingsPanel } from "../panels/settings";
import { DownloadsPanel } from "../panels/downloads";
import { BookmarksPanel } from "../panels/bookmarks";

const NAV = [
  {
    title: "浏览器",
    items: [
      ["bookmarks", "书签", Bookmark],
      ["browser-history", "网页历史", History],
      ["downloads", "下载", Download],
    ],
  },
  {
    title: "媒体库",
    items: [
      ["works", "作品库", Library],
      ["history", "作品访问", Clock],
      ["ratings", "评分", Star],
      ["center", "全站数据中心", Database],
      ["candidates", "候选与推荐", Compass],
      ["overview", "总览", ChartNoAxesColumn],
    ],
  },
  {
    title: "工具",
    items: [
      ["ai-agent", "AI 智能助理", Sparkles],
      ["settings", "设置", Settings],
    ],
  },
] as const satisfies readonly {
  title: string;
  items: readonly [Panel, string, typeof History][];
}[];

export function Workspace() {
  const mode = useBrowser((s) => s.mode);
  const panel = useUi((s) => s.panel);
  const setPanel = useUi((s) => s.setPanel);

  return (
    <div id="agentWorkspace" className={S.workspace} hidden={mode !== "settings"}>
      <nav className={S.sidebar}>
        <Button
          variant="outline"
          size="sm"
          className="justify-start"
          onClick={() => fire(api.setBrowserMode("browser"))}
        >
          <ArrowLeft />
          返回浏览
        </Button>
        {NAV.map(({ title, items }) => (
          <div key={title} className={S.navMenu}>
            <h3 className="px-3 mb-1.5 text-[11px] tracking-widest text-muted-foreground">
              {title}
            </h3>
            {items.map(([target, label, Icon]) => (
              <button
                type="button"
                key={target}
                className={cn(S.navItem, panel === target && S.navItemActive)}
                aria-current={panel === target ? "page" : undefined}
                data-target={target}
                onClick={() => setPanel(target)}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <main className={S.mainContent}>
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
        <div id="bookmarks" className={cn(S.tabPanel, panel === "bookmarks" && S.tabPanelActive)}>
          <BookmarksPanel active={panel === "bookmarks"} />
        </div>
        <div id="settings" className={cn(S.tabPanel, panel === "settings" && S.tabPanelActive)}>
          <SettingsPanel />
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
