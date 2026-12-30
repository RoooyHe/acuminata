import type { TabCommand } from "../../shared/tab-command.ts";
import type {
  BookmarkRow,
  DownloadRow,
  ProfileRow,
  ClashStatus,
  GatewayToolInfo,
  GatewayGrant,
  PendingAction,
  GatewayAuditEntry,
  WorkRow,
  WorkDetail,
  Health,
  WatchlistEntry,
  AdapterPackage,
  CatalogTerm,
  TagFacet,
  CatalogFilter,
  CatalogRow,
  CatalogPatch,
  Candidate,
  Recommendation,
  BrowserHistoryEntry,
  PlaybackEntry,
} from "./models";
import type { BrowserState, HistoryRecord, RatingOverlayState } from "../../shared/types";
import type {
  BrowserDataKind,
  PermissionDecision,
  SitePermission,
} from "../../shared/browser-privacy";
type WindowBounds = { x: number; y: number; width: number; height: number };
type RouteName = (typeof import("../../shared/ipc-routes").ROUTES)[number]["name"];
type AssertNever<T extends never> = T;
export type RouteMismatch = AssertNever<
  Exclude<RouteName, keyof ElectronAPI> | Exclude<keyof ElectronAPI, RouteName>
>;

export interface ElectronAPI {
  listLogins(
    profileId: string,
  ): Promise<{ available: boolean; entries: { id: string; origin: string; username: string }[] }>;
  saveLogin(profileId: string, address: string, username: string, password: string): Promise<void>;
  removeLogin(profileId: string, id: string): Promise<void>;
  fillLogin(profileId: string, id: string, tabId: number): Promise<boolean>;
  desktopStatus(): Promise<import("../../shared/desktop").DesktopStatus>;
  desktopAction(action: "defaults" | "check"): Promise<void>;
  openPrivateWindow(): Promise<void>;
  getRecords(): Promise<HistoryRecord[]>;
  getBounds(): Promise<WindowBounds | null>;
  saveBounds(bounds: WindowBounds): Promise<boolean>;
  getLocale(): Promise<{ code: string; data: Record<string, unknown> }>;
  setLocale(code: string): Promise<boolean>;
  agentGetProfile(): Promise<{
    preferences: { key: string; weight: number; value: unknown }[];
    antiPatterns: string[];
    insights: { key: string; value: unknown; weight: number }[];
    domainHealth: Record<string, unknown>;
  }>;
  rateFromOverlay(tabId: number, recordId: string, rating: number): Promise<void>;
  onRatingOverlay(callback: (state: RatingOverlayState | null) => void): void;
  getBrowserHistory(): Promise<BrowserHistoryEntry[]>;
  getSitePermissions(profileId: string): Promise<PermissionDecision[]>;
  resetSitePermission(profileId: string, origin: string, permission: SitePermission): Promise<void>;
  clearBrowserData(
    profileId: string,
    kind: BrowserDataKind,
    hours: 0 | 1 | 24 | 168,
    origin?: string,
  ): Promise<void>;
  getContinueWatching(): Promise<PlaybackEntry[]>;
  saveReadingArticle(
    profile: string,
    tabId: number,
    url: string,
  ): Promise<{ id: string; created: boolean }>;
  getReadingList(
    profile: string,
    query: import("../../shared/reading-list").ReadingQuery,
  ): Promise<import("../../shared/reading-list").ReadingPage>;
  getReadingArticle(
    profile: string,
    id: string,
  ): Promise<import("../../shared/reading-list").ReadingArticle>;
  editReadingArticle(
    profile: string,
    id: string,
    edit: import("../../shared/reading-list").ReadingEdit,
  ): Promise<void>;
  exportReadingArticle(profile: string, id: string): Promise<boolean>;
  refreshReadingArticle(profile: string, tabId: number, url: string, id: string): Promise<void>;
  batchReadingArticles(
    profile: string,
    ids: string[],
    action: import("../../shared/reading-list").ReadingBatch,
  ): Promise<void>;
  readingArchiveFile(
    profile: string,
    action: import("../../shared/reading-list").ReadingArchive,
  ): Promise<{ count: number; skipped: number } | null>;
  getBrowserState(): Promise<BrowserState>;
  newBrowserTab(): Promise<BrowserState>;
  openBrowserResult(
    profileId: string,
    activeTabId: number,
    url: string,
    target: import("../../shared/browser-search").ResultTarget,
  ): Promise<void>;
  activateBrowserTab(tabId: number): Promise<BrowserState>;
  closeBrowserTab(tabId: number): Promise<BrowserState>;
  browserTabCommand(tabId: number, command: TabCommand): Promise<void>;
  organizeTabs(
    profile: string,
    action: import("../../shared/tab-workspace").OrganizeTabs,
  ): Promise<number>;
  getTabCollections(profile: string): Promise<import("../../shared/tab-workspace").TabCollection[]>;
  tabCollectionFile(
    profile: string,
    action: import("../../shared/tab-workspace").CollectionFile,
  ): Promise<number | null>;
  getTabMemory(
    profileId: string,
  ): Promise<{ id: number; pid: number; workingSetKb: number; canSleep: boolean }[]>;
  setBrowserPreferences(
    profileId: string,
    prefs: import("../../shared/browser-preferences").BrowserPreferences,
  ): Promise<void>;
  controlDownload(
    profileId: string,
    id: string,
    action: "pause" | "resume" | "cancel" | "retry",
  ): Promise<void>;
  navigateBrowser(address: string): Promise<BrowserState>;
  browserAction(action: "back" | "forward" | "reload"): Promise<BrowserState>;
  setBrowserMode(mode: "browser" | "settings"): Promise<BrowserState>;
  onBrowserShortcut(
    cb: (
      key:
        | import("../../shared/browser-preferences").Shortcut
        | "back"
        | "forward"
        | "tab"
        | "previous"
        | "zoomIn"
        | "zoomOut"
        | "zoomReset"
        | `tab-${number}`,
    ) => void,
  ): void;
  onBrowserState(cb: (state: BrowserState) => void): void;
  getRecordsPage(
    page: number,
    pageSize: number,
    filter: string,
    search: string,
  ): Promise<{ records: HistoryRecord[]; total: number }>;
  getWorksPage(
    page: number,
    pageSize: number,
    options: { site?: string; sort?: string },
  ): Promise<{ works: WorkRow[]; total: number }>;
  getWorkDetail(workId: string): Promise<WorkDetail | null>;
  saveLocalCopy(workId: string): Promise<{ file: string; reused: boolean }>;
  getWorkHealth(): Promise<Health>;
  getUnattributedPage(
    page: number,
    pageSize: number,
    search: string,
  ): Promise<{ records: HistoryRecord[]; total: number }>;
  getStatistics(): Promise<{
    total: number;
    today: number;
    sites: number;
    enabled: boolean;
    domainCounts: Record<string, number>;
    topDomain: string | null;
  }>;
  getWatchlist(): Promise<WatchlistEntry[]>;
  getCatalogPage(filter: CatalogFilter): Promise<{
    total: number;
    categories: string[];
    rows: CatalogRow[];
    labels?: (TagFacet & { total: number })[];
  }>;
  metadataControl(
    ...args:
      | ["pause" | "status" | "tagsStatus" | "tagsStart" | "tagsOnce" | "tagsPause"]
      | ["start" | "once", string]
  ): Promise<{
    active: boolean;
    enabled: boolean;
    busy: boolean;
    pending: number;
    completed: number;
    filled: number;
    last: number;
    error: string;
    fingerprint: string;
    model: string;
    origin: string;
    provider: string;
    configIssue?: string;
    accepted?: number;
  }>;
  catalogInsights(): Promise<{
    total: number;
    missingAuthors: number;
    review: number;
    missingTags: number;
    inferredTags: number;
    markersOnly: number;
    authors: CatalogTerm[];
    tags: CatalogTerm[];
  }>;
  catalogControl(
    ...args:
      ["start" | "pause" | "status" | "check" | "retry"] | ["switch" | "upgrade" | "scope", string]
  ): Promise<{
    current: string;
    size: number;
    enabled: boolean;
    busy: boolean;
    domain: string;
    scope: string;
    choices: { path: string; name: string }[];
    redirect: string;
    history: { from: string; domain: string; at: number; matches: number }[];
    lists: {
      name: string;
      page: number;
      pages: number;
      total: number;
      added: number;
      changed: number;
      unchanged: number;
      elapsed: number;
      delta: number;
      tries: number;
      refresh: number;
      next: number | null;
      count: number;
      updated: number;
      error: string;
    }[];
  }>;
  editCatalog(url: string, patch: CatalogPatch): Promise<boolean>;
  getCandidates(): Promise<Candidate[]>;
  getRecommendations(): Promise<Recommendation[]>;
  getAdapterPackages(): Promise<AdapterPackage[]>;
  readAdapterPackage(file: string): Promise<string>;
  saveAdapterPackage(file: string, text: string): Promise<AdapterPackage[]>;
  getAiConfig(): Promise<{
    provider: string;
    endpoint: string;
    apiKey: string;
    model: string;
  }>;
  getEnabled(): Promise<boolean>;
  openUrl(url: string): Promise<unknown>;
  setRecordRating(id: string, rating: number): Promise<HistoryRecord | null>;
  toggleRecordPin(id: string, pinned: boolean, score: number): Promise<HistoryRecord | null>;
  deleteRecords(ids: string[]): Promise<boolean>;
  backfillWorks(taskId?: string): Promise<unknown>;
  reparseWorks(taskId?: string): Promise<unknown>;
  fetchCandidates(resume?: boolean): Promise<{
    fetched: number;
    remaining: number;
    inserted: number;
    updated: number;
    failures: unknown[];
  }>;
  removeCandidate(id: string): Promise<boolean>;
  clearCandidates(): Promise<boolean>;
  rankWithAgent(): Promise<{ count: number; model: boolean }>;
  rankCandidates(): Promise<number>;
  triggerAgentAnalysis(command: string): Promise<unknown>;
  agentAutoClean(): Promise<unknown>;
  agentGetPending(): Promise<PendingAction[]>;
  agentApproveActions(actionIds: string[]): Promise<unknown>;
  agentDismissActions(actionIds: string[]): Promise<unknown>;
  acceptRecommendation(id: string): Promise<HistoryRecord | null>;
  rejectRecommendation(id: string): Promise<boolean>;
  clearRecommendations(): Promise<boolean>;
  addToWatchlist(entry: WatchlistEntry): Promise<boolean>;
  removeFromWatchlist(domain: string): Promise<boolean>;
  setEnabled(value: boolean): Promise<boolean>;
  exportData(): Promise<unknown>;
  clearRecords(): Promise<boolean>;
  setAiConfig(config: {
    provider: string;
    endpoint: string;
    apiKey: string;
    model: string;
  }): Promise<unknown>;
  loadAdapterPackage(text: string, fileName: string): Promise<AdapterPackage[]>;
  setAdapterPackageEnabled(file: string, enabled: boolean): Promise<AdapterPackage[]>;
  removeAdapterPackage(file: string): Promise<AdapterPackage[]>;
  reloadAdapters(): Promise<AdapterPackage[]>;
  backupDatabase(): Promise<string>;
  cancelTask(taskId: string): Promise<boolean>;
  getBookmarks(folder?: string): Promise<BookmarkRow[]>;
  bookmarkFile(
    profile: string,
    action: "import" | "export",
  ): Promise<{ count: number; skipped: number } | null>;
  updateBookmark(id: string, title: string, folder: string): Promise<BookmarkRow>;
  addBookmark(url: string, title?: string, folder?: string): Promise<BookmarkRow>;
  removeBookmark(id: string): Promise<boolean>;
  findBookmark(url: string): Promise<BookmarkRow | null>;
  getDownloads(limit?: number): Promise<DownloadRow[]>;
  searchDownloads(
    profileId: string,
    search: string,
    page: number,
  ): Promise<{ items: DownloadRow[]; total: number }>;
  removeDownload(id: string): Promise<boolean>;
  clearDownloads(): Promise<boolean>;
  revealDownload(id: string): Promise<boolean>;
  getProfiles(): Promise<ProfileRow[]>;
  createProfile(name: string): Promise<ProfileRow>;
  removeProfile(id: string): Promise<boolean>;
  switchProfile(id: string): Promise<ProfileRow[]>;
  getGatewayTools(): Promise<GatewayToolInfo[]>;
  getGatewayGrants(subject?: string): Promise<GatewayGrant[]>;
  grantCapability(
    subject: string,
    capability: string,
    scope?: string,
    ttlMs?: number,
  ): Promise<GatewayGrant>;
  revokeCapability(grantId: string): Promise<boolean>;
  getGatewayAudit(limit?: number): Promise<GatewayAuditEntry[]>;
  getClashStatus(): Promise<ClashStatus>;
  loadClashConfig(source: string): Promise<ClashStatus>;
  startClash(): Promise<ClashStatus>;
  stopClash(): Promise<ClashStatus>;
  testClashDelays(): Promise<Array<{ name: string; delay: number | null }>>;
  selectClashNode(name: string): Promise<ClashStatus>;
  setClashCorePath(corePath: string): Promise<ClashStatus>;
  onUpdate(cb: (data: any) => void): void;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
