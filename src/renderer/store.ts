// 渲染层的状态：浏览器状态（标签页、模式）、界面状态（当前面板、搜索、选中项）、
// 提示条。
//
// 浏览器状态来自主进程的推送（browser:state），这里是它的一面镜子；
// 面板数据不在这里——那些走 TanStack Query（见 api.ts）。

import { useEffect, useRef } from "react";
import { create } from "zustand";
import { defaultPreferences, type BrowserPreferences } from "../shared/browser-preferences";
import { api } from "./api";
import { queryClient } from "./query-client";
import type { BrowserState, BrowserTabState } from "../shared/types";

export type Panel =
  | "quick"
  | "tabs"
  | "reading"
  | "works"
  | "browser-history"
  | "history"
  | "ratings"
  | "center"
  | "candidates"
  | "overview"
  | "ai-agent"
  | "downloads"
  | "bookmarks"
  | "settings";

interface BrowserStore {
  splits: NonNullable<BrowserState["splits"]>;
  split?: BrowserState["split"];
  preferences: BrowserPreferences;
  mode: "browser" | "settings";
  activeTabId: number;
  profileId: string;
  tabs: BrowserTabState[];
  apply(state: BrowserState): void;
}

export const useBrowser = create<BrowserStore>((set, get) => ({
  splits: [],
  preferences: defaultPreferences,
  mode: "browser",
  activeTabId: 0,
  profileId: "default",
  tabs: [],
  apply(state) {
    if (state.profileId !== get().profileId) {
      queryClient.clear();
      useUi.setState(useUi.getInitialState(), true);
    }
    set({
      preferences: state.preferences || defaultPreferences,
      split: state.split,
      splits: state.splits ?? [],
      mode: state.mode,
      activeTabId: state.activeTabId,
      profileId: state.profileId,
      tabs: state.tabs || [],
    });
  },
}));

/** 订阅主进程的浏览器状态（只订阅一次）。 */
export function useBrowserStateFeed() {
  const apply = useBrowser((s) => s.apply);
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    api
      .getBrowserState()
      .then(apply)
      .catch(() => {});
    api.onBrowserState(apply);
  }, [apply]);
}

export type CandidateView = "recommendations" | "pool" | "catalog";

interface UiStore {
  quickReturn: Panel | null;
  openQuick(): void;
  readingId: string | null;
  openReading: (id: string | null) => void;
  candidateView: CandidateView;
  recommendationStatus: string;
  setCandidateView(view: CandidateView): void;
  setRecommendationStatus(status: string): void;
  openRecommendations(): void;
  panel: Panel;
  historyQuery: string;
  ratingsQuery: string;
  ratingsFilter: "all" | "rated";
  workId: string | null;
  unattributed: boolean;
  toast: { text: string; type: "success" | "error" } | null;
  setPanel(panel: Panel): void;
  setHistoryQuery(query: string): void;
  setRatingsQuery(query: string): void;
  setRatingsFilter(filter: "all" | "rated"): void;
  openWork(workId: string): void;
  backToWorks(): void;
  showUnattributed(): void;
  notify(text: string, type?: "success" | "error"): void;
  dismissToast(): void;
}

export const useUi = create<UiStore>((set, get) => ({
  quickReturn: null,
  openQuick: () => {
    const mode = useBrowser.getState().mode;
    if (mode === "settings" && get().panel === "quick") {
      window.dispatchEvent(new Event("quick-focus"));
      return;
    }
    set((state) => ({ quickReturn: mode === "browser" ? null : state.panel, panel: "quick" }));
    if (mode === "browser")
      api.setBrowserMode("settings").catch((e) => get().notify(e.message, "error"));
  },
  readingId: null,
  openReading: (readingId) => set({ readingId, panel: "reading" }),
  panel: "works",
  candidateView: "recommendations",
  recommendationStatus: "all",
  setCandidateView: (candidateView) => set({ candidateView }),
  setRecommendationStatus: (recommendationStatus) => set({ recommendationStatus }),
  openRecommendations: () =>
    set({
      panel: "candidates",
      candidateView: "recommendations",
      recommendationStatus: "all",
      unattributed: false,
    }),
  historyQuery: "",
  ratingsQuery: "",
  ratingsFilter: "all",
  workId: null,
  unattributed: false,
  toast: null,
  setPanel: (panel) => set({ panel, unattributed: false }),
  setHistoryQuery: (historyQuery) => set({ historyQuery }),
  setRatingsQuery: (ratingsQuery) => set({ ratingsQuery }),
  setRatingsFilter: (ratingsFilter) => set({ ratingsFilter }),
  openWork: (workId) => set({ workId, unattributed: false }),
  backToWorks: () => set({ workId: null }),
  showUnattributed: () => set({ unattributed: true, workId: null }),
  notify: (text, type = "success") => {
    set({ toast: { text, type } });
    setTimeout(() => {
      set((s) => (s.toast && s.toast.text === text ? { toast: null } : {}));
    }, 2500);
  },
  dismissToast: () => set({ toast: null }),
}));
