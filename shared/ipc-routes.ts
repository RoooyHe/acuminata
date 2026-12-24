// 渲染层能调的每一件事，只此一张表（preload 按它生成 window.electronAPI）。
//   name    → window.electronAPI 上的属性名
//   channel → IPC 通道；必须与 agent/ipc-dispatcher.ts 注册的 handler 一一对应
//             （test/ipc-contract.test.js 两个方向都断言）
//   invoke  → true: ipcRenderer.invoke，false: 主进程推给渲染层的事件
//
// 放在 shared/ 是为了让 preload（TS）与测试（node）读同一份，不存在第二份手写清单。

export interface IpcRoute {
  name: string;
  channel: string;
  invoke: boolean;
}

export const ROUTES: IpcRoute[] = [
  { name: "getBrowserHistory", channel: "browser:history", invoke: true },
  { name: "getContinueWatching", channel: "browser:continue-watching", invoke: true },
  { name: "rateFromOverlay", channel: "rating-overlay:rate", invoke: true },
  { name: "onRatingOverlay", channel: "rating-overlay:state", invoke: false },
  { name: "getBrowserState", channel: "browser:state:get", invoke: true },
  { name: "newBrowserTab", channel: "browser:tab:new", invoke: true },
  { name: "activateBrowserTab", channel: "browser:tab:activate", invoke: true },
  { name: "closeBrowserTab", channel: "browser:tab:close", invoke: true },
  { name: "navigateBrowser", channel: "browser:navigate", invoke: true },
  { name: "browserAction", channel: "browser:action", invoke: true },
  { name: "setBrowserMode", channel: "browser:mode:set", invoke: true },
  { name: "onBrowserShortcut", channel: "browser:shortcut", invoke: false },
  { name: "onBrowserState", channel: "browser:state", invoke: false },
  // Records
  { name: "getRecordsPage", channel: "records:page", invoke: true },
  { name: "getWorksPage", channel: "works:page", invoke: true },
  { name: "getWorkDetail", channel: "works:detail", invoke: true },
  { name: "saveLocalCopy", channel: "works:save-local-copy", invoke: true },
  { name: "getWorkHealth", channel: "works:health", invoke: true },
  { name: "getUnattributedPage", channel: "works:unattributed", invoke: true },
  { name: "backfillWorks", channel: "works:backfill", invoke: true },
  { name: "reparseWorks", channel: "works:reparse", invoke: true },
  { name: "cancelTask", channel: "tasks:cancel", invoke: true },
  { name: "getRecords", channel: "records:list", invoke: true },
  { name: "getStatistics", channel: "records:stats", invoke: true },
  { name: "clearRecords", channel: "records:clear", invoke: true },
  { name: "deleteRecords", channel: "records:delete", invoke: true },
  { name: "exportData", channel: "records:export", invoke: true },
  { name: "toggleRecordPin", channel: "records:pin", invoke: true },
  { name: "setRecordRating", channel: "records:rating", invoke: true },
  { name: "openUrl", channel: "records:open-url", invoke: true },
  // Adapter packages (.ata): loaded from the settings page
  { name: "getAdapterPackages", channel: "adapters:list", invoke: true },
  { name: "loadAdapterPackage", channel: "adapters:load", invoke: true },
  { name: "setAdapterPackageEnabled", channel: "adapters:set-enabled", invoke: true },
  { name: "removeAdapterPackage", channel: "adapters:remove", invoke: true },
  { name: "reloadAdapters", channel: "adapters:reload", invoke: true },
  // Watchlist
  { name: "getWatchlist", channel: "watchlist:get", invoke: true },
  { name: "addToWatchlist", channel: "watchlist:add", invoke: true },
  { name: "removeFromWatchlist", channel: "watchlist:remove", invoke: true },
  // Settings
  { name: "getEnabled", channel: "settings:enabled", invoke: true },
  { name: "setEnabled", channel: "settings:set-enabled", invoke: true },
  { name: "getBounds", channel: "settings:bounds", invoke: true },
  { name: "saveBounds", channel: "settings:save-bounds", invoke: true },
  // Locale
  { name: "getLocale", channel: "locale:get", invoke: true },
  { name: "setLocale", channel: "locale:set", invoke: true },
  // AI
  { name: "getAiConfig", channel: "ai:config:get", invoke: true },
  { name: "setAiConfig", channel: "ai:config:set", invoke: true },
  // Candidates
  {name:"metadataControl",channel:"catalog:metadata",invoke:true},
  { name: "catalogInsights", channel: "catalog:insights", invoke: true },
  { name: "catalogControl", channel: "catalog:control", invoke: true },
  { name: "editCatalog", channel: "catalog:edit", invoke: true },
  { name: "getCatalogPage", channel: "catalog:page", invoke: true },
  { name: "getCandidates", channel: "candidates:list", invoke: true },
  { name: "fetchCandidates", channel: "candidates:fetch", invoke: true },
  { name: "removeCandidate", channel: "candidates:remove", invoke: true },
  { name: "clearCandidates", channel: "candidates:clear", invoke: true },
  // Recommendations
  { name: "getRecommendations", channel: "recommendations:list", invoke: true },
  { name: "rankWithAgent", channel: "recommendations:agent", invoke: true },
  { name: "rankCandidates", channel: "recommendations:rank", invoke: true },
  { name: "rejectRecommendation", channel: "recommendations:reject", invoke: true },
  { name: "acceptRecommendation", channel: "recommendations:accept", invoke: true },
  { name: "clearRecommendations", channel: "recommendations:clear", invoke: true },
  // Agent
  { name: "agentGetPending", channel: "agent:pending", invoke: true },
  { name: "agentApproveActions", channel: "agent:approve", invoke: true },
  { name: "agentDismissActions", channel: "agent:dismiss", invoke: true },
  { name: "agentGetProfile", channel: "agent:profile", invoke: true },
  { name: "triggerAgentAnalysis", channel: "agent:analyze", invoke: true },
  { name: "agentAutoClean", channel: "agent:auto-clean", invoke: true },
  // Data-update events (broadcast from main)
  { name: "backupDatabase", channel: "db:backup", invoke: true },
  // 浏览器基础：书签 / 下载 / Profile
  { name: "getBookmarks", channel: "bookmarks:list", invoke: true },
  { name: "addBookmark", channel: "bookmarks:add", invoke: true },
  { name: "removeBookmark", channel: "bookmarks:remove", invoke: true },
  { name: "findBookmark", channel: "bookmarks:find", invoke: true },
  { name: "getDownloads", channel: "downloads:list", invoke: true },
  { name: "removeDownload", channel: "downloads:remove", invoke: true },
  { name: "clearDownloads", channel: "downloads:clear", invoke: true },
  { name: "revealDownload", channel: "downloads:reveal", invoke: true },
  { name: "getProfiles", channel: "profiles:list", invoke: true },
  { name: "createProfile", channel: "profiles:create", invoke: true },
  { name: "removeProfile", channel: "profiles:remove", invoke: true },
  { name: "switchProfile", channel: "profiles:switch", invoke: true },
  // Clash 内核（mihomo）：机场配置、起停、测速、切节点
  { name: "getClashStatus", channel: "clash:status", invoke: true },
  { name: "loadClashConfig", channel: "clash:load", invoke: true },
  { name: "startClash", channel: "clash:start", invoke: true },
  { name: "stopClash", channel: "clash:stop", invoke: true },
  { name: "testClashDelays", channel: "clash:test", invoke: true },
  { name: "selectClashNode", channel: "clash:select", invoke: true },
  { name: "setClashCorePath", channel: "clash:core", invoke: true },
  // 能力网关（ADR-0019）：工具清单、授权、审计
  { name: "getGatewayTools", channel: "gateway:tools", invoke: true },
  { name: "getGatewayGrants", channel: "gateway:grants", invoke: true },
  { name: "grantCapability", channel: "gateway:grant", invoke: true },
  { name: "revokeCapability", channel: "gateway:revoke", invoke: true },
  { name: "getGatewayAudit", channel: "gateway:audit", invoke: true },
  { name: "onUpdate", channel: "data-update", invoke: false },
];
