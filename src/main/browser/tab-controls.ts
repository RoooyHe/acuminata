import type { WebContents } from "electron";
import type { TabCommand } from "../../shared/tab-command.ts";
import { isWebAddress } from "./address.js";
import { arrangeTabs } from "./tab-workspace.ts";
import type { TabFlags } from "../../shared/tab-workspace.ts";

interface Tab extends TabFlags {
  id: number;
  contents: WebContents;
  deferredUrl?: string;
  requestedUrl?: string;
  findRequest?: number;
  find?: { current: number; total: number };
}

const zoomSteps = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];
function zoom(contents: WebContents, action: string) {
  const current = Math.round(contents.getZoomFactor() * 100);
  const next =
    action === "zoomIn"
      ? (zoomSteps.find((x) => x > current) ?? 500)
      : action === "zoomOut"
        ? (zoomSteps.findLast((x) => x < current) ?? 25)
        : 100;
  contents.setZoomFactor(next / 100);
}

export function applyTabFlags(tab: Tab, flags: TabFlags) {
  tab.pinned = !!flags.pinned;
  tab.group = (!flags.pinned && flags.group) || undefined;
  tab.folded = !!tab.group && !!flags.folded;
  tab.muted = !!flags.muted;
  tab.contents.setAudioMuted(tab.muted);
}

export function createTabControls({
  tabs,
  activeTab,
  createTab,
  isLive,
  canChange,
  requestClose,
  activateTab,
  publishState,
  notifyStateChange,
}: {
  tabs: Map<number, Tab>;
  activeTab: () => Tab | null;
  createTab: () => Tab;
  isLive: (tab: Tab) => boolean;
  canChange: () => boolean;
  requestClose: (tab: Tab) => Promise<boolean>;
  activateTab: (id: number) => void;
  publishState: () => void;
  notifyStateChange: () => void;
}) {
  // 只在当前窗口和当前用户内保留。页面销毁时 WebContents 已不可读。
  let closed: (TabFlags & { url: string; index: number; timestamp: number })[] = [];
  function rememberClosed(tab: Tab, index: number) {
    const url = tab.deferredUrl || tab.requestedUrl;
    if (!url || !isWebAddress(url)) return;
    closed.unshift({
      url,
      index,
      pinned: !!tab.pinned,
      muted: !!tab.muted,
      group: tab.group,
      folded: tab.folded,
      timestamp: Date.now(),
    });
    closed.length = Math.min(25, closed.length);
  }
  function clearClosed(origin?: string, cutoff = 0) {
    closed = closed.filter(
      (entry) => entry.timestamp < cutoff || (origin && new URL(entry.url).origin !== origin),
    );
  }
  function bind(tab: Tab) {
    const wc = tab.contents;
    wc.on("audio-state-changed", () => {
      if (isLive(tab)) publishState();
    });
    wc.on("zoom-changed", (_event, direction) => {
      if (!isLive(tab) || activeTab() !== tab) return;
      zoom(wc, direction === "in" ? "zoomIn" : "zoomOut");
      publishState();
    });
    wc.on("did-start-navigation", (_event, _url, inPlace, main) => {
      if (!main || inPlace) return;
      tab.findRequest = undefined;
      tab.find = undefined;
    });
    wc.on("found-in-page", (_event, result) => {
      if (!isLive(tab) || result.requestId !== tab.findRequest || !result.finalUpdate) return;
      tab.find = { current: result.activeMatchOrdinal, total: result.matches };
      publishState();
    });
  }
  // 同一张 Map 决定显示、快捷键、关闭后选中和快照顺序。固定标签始终排在前面。
  function place(tab: Tab, index: number) {
    const rest = [...tabs.values()].filter((item) => item !== tab);
    const boundary = rest.filter((item) => item.pinned).length;
    rest.splice(tab.pinned ? Math.min(boundary, index) : Math.max(boundary, index), 0, tab);
    tabs.clear();
    for (const item of rest) tabs.set(item.id, item);
    arrangeTabs(tabs);
  }
  async function command(id: number, action: TabCommand) {
    const tab = tabs.get(id);
    if (!tab || !isLive(tab) || !canChange()) return false;
    const wc = tab.contents;
    const order = [...tabs.values()];
    const index = order.indexOf(tab);
    switch (action.type) {
      case "pin":
        tab.pinned = !tab.pinned;
        place(tab, tab.pinned ? order.length : 0);
        break;
      case "move": {
        const target = order.findIndex((item) => item.id === action.target);
        if (target < 0 || target === index) return false;
        if (!tab.pinned && !order[target].pinned) {
          tab.group = order[target].group;
          tab.folded = order[target].folded;
        }
        place(tab, target);
        break;
      }
      case "mute":
        tab.muted = !tab.muted;
        wc.setAudioMuted(tab.muted);
        break;
      case "duplicate":
      case "reopen": {
        const entry =
          action.type === "reopen"
            ? closed.shift()
            : {
                url: tab.deferredUrl || wc.getURL(),
                index: index + 1,
                pinned: false,
                muted: tab.muted,
                group: tab.group,
                folded: tab.folded,
              };
        if (!entry || !isWebAddress(entry.url)) return false;
        const created = createTab();
        applyTabFlags(created, entry);
        created.deferredUrl = entry.url;
        place(created, entry.index);
        activateTab(created.id);
        return true;
      }
      case "closeOthers":
      case "closeRight":
        for (const item of order.slice(action.type === "closeRight" ? index + 1 : 0).reverse()) {
          if (!isLive(tab) || !canChange()) break;
          if (item !== tab && !item.pinned && isLive(item) && !(await requestClose(item))) break;
        }
        return false;
      case "find":
        if (action.text && (activeTab() !== tab || !isWebAddress(wc.getURL()))) return false;
        tab.find = undefined;
        tab.findRequest = undefined;
        if (!action.text) wc.stopFindInPage("clearSelection");
        else
          tab.findRequest = wc.findInPage(action.text, {
            findNext: !action.direction,
            forward: action.direction !== "previous",
          });
        publishState();
        return false;
      case "zoomIn":
      case "zoomOut":
      case "zoomReset":
        if (activeTab() !== tab || !isWebAddress(wc.getURL())) return false;
        zoom(wc, action.type);
        publishState();
        return false;
      default:
        return false;
    }
    notifyStateChange();
    return false;
  }
  return { bind, rememberClosed, clearClosed, command, canReopen: () => !!closed.length };
}
