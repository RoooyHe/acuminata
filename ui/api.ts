// 渲染层与桌面端之间那一层：类型化的 IPC 门面 + TanStack Query 的查询钩子。
//
// 契约的形状在 shared/types.d.ts（preload 的路由表是它的另一面）。所有跨进程
// 调用都从这里走：组件不直接碰 window.electronAPI，也不自己管缓存与失效。

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  type UseMutationResult,
} from "@tanstack/react-query";
import { queryClient } from "./query-client";
import type { BrowserState, HistoryRecord, RatingOverlayState } from "../shared/types";

export interface BookmarkRow {
  id: string;
  url: string;
  title: string;
  folder: string;
  createdAt: number;
}

export interface DownloadRow {
  id: string;
  url: string;
  filename: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  state: string;
  profileId: string;
  startedAt: number;
  finishedAt: number | null;
}

export interface ProfileRow {
  id: string;
  name: string;
  partition: string;
  createdAt: number;
}

export interface ClashNode {
  name: string;
  type: string;
  /** 最近一次测速的毫秒数；没测过或测不通是 null。 */
  delay: number | null;
}

export interface ClashStatus {
  running: boolean;
  corePath: string | null;
  proxyUrl: string | null;
  sourceUrl: string | null;
  current: string | null;
  nodes: ClashNode[];
  error: string | null;
}

export interface GatewayToolInfo {
  name: string;
  capability: string;
  description: string;
  sensitive: boolean;
  schema: unknown;
}

export interface GatewayGrant {
  id: string;
  subject: string;
  capability: string;
  scope: string | null;
  grantedAt: number;
  expiresAt: number | null;
}

export interface PendingAction {
  id: string;
  conversation_id: string;
  tool_name: string;
  args: string;
  reason: string | null;
  created_at: number;
}

export interface GatewayAuditEntry {
  id: string;
  timestamp: number;
  subject: string;
  capability: string;
  tool: string;
  args: string;
  outcome: string;
  /** 结果指纹：成功调用才有；被拒 / 参数错 / 失败为 null。 */
  resultHash: string | null;
  resultBytes: number | null;
}

export interface WorkRow {
  id: string;
  title: string;
  score: number;
  visitCount: number;
  sourceCount: number;
  hasLocalCopy: boolean;
  lastVisitAt: number;
  sites: string[];
}

export interface WorkDetail {
  work: WorkRow & { firstSeen: number };
  sources: Array<{
    label: string;
    color: string;
    edition: string;
    visitCount: number;
    lastVisitText: string;
    lastUrl: string;
  }>;
  visits: HistoryRecord[];
  localCopy: boolean;
}

export interface Health {
  unattributedCount: number;
  adapters: Array<{
    key: string;
    label: string;
    kind: string;
    matched: number;
    dropped: number;
    suspect: boolean;
    warning: string;
  }>;
  ambiguousWorks: Array<{
    workA: { id: string; title: string };
    workB: { id: string; title: string };
    kind: string;
    value: string;
  }>;
}

export interface WatchlistEntry {
  domain: string;
  label: string;
  color: string;
  regexFilter?: string;
  regexTarget?: string;
  /** 托管它的 `.ata` 包文件名；用户自己登记的条目没有这个字段。 */
  managedBy?: string;
}

export interface AdapterPackage {
  enabled: boolean;
  file: string;
  name: string;
  format: string;
  origin: string;
  sites: string[];
  openDomains?: Record<string,string>;
  needsMetadataRules?:boolean;
  capabilities: Array<{ id: string; label: string }>;
  /** 脚本包（.ata version 2）：带脚本、声明的工具与它要用到的内核能力。 */
  script: boolean;
  id: string | null;
  tools: string[];
  permissions: string[];
}

export type CatalogTerm = { name: string; total: number; rated: number; stars: number | null };
export type TagFacet={group:string;label:string};
export type CatalogFilter = {
  clean?:boolean;
  facets?:TagFacet[];
  quality?: string;
  page: number;
  category: string;
  search: string;
  status?: string;
  rating?: number;
  author?: string;
  tag?: string;
};
export type CatalogRow = {
  cleanTags?:(TagFacet & {inferred:boolean})[];
  url: string;
  openUrl: string;
  title: string;
  categories: string[];
  duration: string;
  status: string;
  manual: boolean;
  rating: number;
  authors: string[];
  tags: string[];
  authorSource: string;
  tagSource: string;
};
export type CatalogPatch = {
  status?: string;
  rating?: number;
  authors?: string[] | null;
  tags?: string[] | null;
};
export interface Candidate {
  id: string;
  title: string;
  url: string;
  domain: string;
  groupLabel: string;
  listName: string;
  fields: string;
}

export interface Recommendation {
  id: string;
  title: string;
  domain: string;
  reason: string;
}

export interface BrowserHistoryEntry {
  url: string;
  title: string;
  timestamp: number;
  visits: number;
}

export interface PlaybackEntry {
  key: string;
  url: string;
  title: string;
  position: number;
  duration: number;
}

export interface ElectronAPI {
  rateFromOverlay(tabId: number, recordId: string, rating: number): Promise<void>;
  onRatingOverlay(callback: (state: RatingOverlayState | null) => void): void;
  getBrowserHistory(): Promise<BrowserHistoryEntry[]>;
  getContinueWatching(): Promise<PlaybackEntry[]>;
  getBrowserState(): Promise<BrowserState>;
  newBrowserTab(): Promise<BrowserState>;
  activateBrowserTab(tabId: number): Promise<BrowserState>;
  closeBrowserTab(tabId: number): Promise<BrowserState>;
  navigateBrowser(address: string): Promise<BrowserState>;
  browserAction(action: "back" | "forward" | "reload"): Promise<BrowserState>;
  setBrowserMode(mode: "browser" | "settings"): Promise<BrowserState>;
  onBrowserShortcut(cb: (key: "l" | "t" | "w" | "h" | "j" | "tab" | "previous") => void): void;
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
  saveLocalCopy(workId: string): Promise<{file:string;reused:boolean}>;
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
  getCatalogPage(
    filter: CatalogFilter,
  ): Promise<{ total: number; categories: string[]; rows: CatalogRow[]; labels?:(TagFacet&{total:number})[] }>;
  metadataControl(...args:["pause"|"status"|"tagsStatus"|"tagsStart"|"tagsOnce"|"tagsPause"]|["start"|"once",string]):Promise<{
   active:boolean;enabled:boolean;busy:boolean;pending:number;completed:number;filled:number;last:number;error:string;
   fingerprint:string;model:string;origin:string;provider:string;configIssue?:string;accepted?:number;
  }>;
  catalogInsights(): Promise<{
    total: number;
    missingAuthors: number;
    review: number;
    missingTags: number;
    inferredTags: number;
    markersOnly:number;
    authors: CatalogTerm[];
    tags: CatalogTerm[];
  }>;
  catalogControl(
    ...args: ["start" | "pause" | "status" | "check" | "retry"] | ["switch" | "upgrade" | "scope", string]
  ): Promise<{
    current: string;
    size:number;
    enabled: boolean;
    busy: boolean;
    domain: string;
    scope: string;
    choices: {path:string;name:string}[];
    redirect: string;
    history: { from: string; domain: string; at: number; matches: number }[];
    lists: {
      name: string;
      page: number;
      pages:number; total:number; added:number; changed:number; unchanged:number;
      elapsed:number; delta:number; tries:number; refresh:number;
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
  fetchCandidates(
    resume?: boolean,
  ): Promise<{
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
  acceptRecommendation(id: string): Promise<unknown>;
  rejectRecommendation(id: string): Promise<unknown>;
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
  addBookmark(url: string, title?: string, folder?: string): Promise<BookmarkRow>;
  removeBookmark(id: string): Promise<boolean>;
  findBookmark(url: string): Promise<BookmarkRow | null>;
  getDownloads(limit?: number): Promise<DownloadRow[]>;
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

export const api: ElectronAPI = window.electronAPI;

export const PAGE_SIZE = 50;

/** 能力网关（ADR-0019）：工具清单、当前授权、审计尾部。 */
export function useBookmarks() {
  return useQuery({ queryKey: ["bookmarks"], queryFn: () => api.getBookmarks("") });
}

export function useDownloads() {
  return useQuery({
    queryKey: ["downloads"],
    queryFn: () => api.getDownloads(100),
    // 下载进行中时轮询：完成事件不一定及时到。
    refetchInterval: (query) =>
      (query.state.data || []).some((d) => d.state === "in-progress") ? 1000 : false,
  });
}

export function useProfiles() {
  return useQuery({ queryKey: ["profiles"], queryFn: () => api.getProfiles() });
}

/** Agent 拦下的待审批动作（写库、评分这类）。批准 / 拒绝后由广播作废。 */
export function useAgentPending() {
  return useQuery({ queryKey: ["agent", "pending"], queryFn: () => api.agentGetPending() });
}

export function useGatewayTools() {
  return useQuery({ queryKey: ["gateway", "tools"], queryFn: () => api.getGatewayTools() });
}

export function useGatewayGrants() {
  return useQuery({ queryKey: ["gateway", "grants"], queryFn: () => api.getGatewayGrants() });
}

export function useGatewayAudit() {
  return useQuery({ queryKey: ["gateway", "audit"], queryFn: () => api.getGatewayAudit(20) });
}

/**
 * 发出去就不管的调用：失败也不该变成「未处理的 Promise 拒绝」（那会在渲染层
 * 留下一条控制台错误）。要处理失败的地方用 await + try。
 */
export function fire(promise: Promise<unknown>) {
  promise.catch(() => {});
}

/** 访问列表（历史 / 评分 / 未归类）：分页累加，「加载更多」直接接下一页。 */
export function useRecordsPage(filter: string, search: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: ["records", filter, search],
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.getRecordsPage(pageParam as number, PAGE_SIZE, filter, search),
    getNextPageParam: (last, pages) =>
      pages.length * PAGE_SIZE < last.total ? pages.length + 1 : undefined,
  });
}

export function useUnattributed(search: string) {
  return useInfiniteQuery({
    queryKey: ["unattributed", search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.getUnattributedPage(pageParam as number, PAGE_SIZE, search),
    getNextPageParam: (last, pages) =>
      pages.length * PAGE_SIZE < last.total ? pages.length + 1 : undefined,
  });
}

export function useWorksPage(site: string, sort: string) {
  return useInfiniteQuery({
    queryKey: ["works", site, sort],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.getWorksPage(pageParam as number, PAGE_SIZE, { site, sort }),
    getNextPageParam: (last, pages) =>
      pages.length * PAGE_SIZE < last.total ? pages.length + 1 : undefined,
  });
}

export function useWorkDetail(workId: string | null) {
  return useQuery({
    queryKey: ["work", workId],
    enabled: !!workId,
    queryFn: () => api.getWorkDetail(workId as string),
  });
}

export const useStats = () => useQuery({ queryKey: ["stats"], queryFn: () => api.getStatistics() });

export const useHealth = () =>
  useQuery({ queryKey: ["health"], queryFn: () => api.getWorkHealth() });

export const useWatchlist = () =>
  useQuery({ queryKey: ["watchlist"], queryFn: () => api.getWatchlist() });

export const useInsights = (enabled: boolean) =>
  useQuery({
    queryKey: ["catalog-insights"],
    queryFn: () => api.catalogInsights(),
    enabled,
    staleTime: 30000,
  });
export const useMetadata=(tags=false)=>useQuery({queryKey:["metadata",tags],queryFn:()=>api.metadataControl(tags?"tagsStatus":"status"),refetchInterval:6000});
export const useCatalogSync = () =>
  useQuery({
    queryKey: ["catalog-sync"],
    queryFn: () => api.catalogControl("status"),
    refetchInterval: 4000,
  });
export const useCatalog = (filter: CatalogFilter) =>
  useQuery({ queryKey: ["catalog", filter], queryFn: () => api.getCatalogPage(filter) });
export const useCandidates = () =>
  useQuery({ queryKey: ["candidates"], queryFn: () => api.getCandidates() });

export const useRecommendations = () =>
  useQuery({
    queryKey: ["recommendations"],
    queryFn: () => api.getRecommendations(),
  });

export const useAdapterPackages = () =>
  useQuery({
    queryKey: ["adapterPackages"],
    queryFn: () => api.getAdapterPackages(),
  });

export const useAiConfig = () =>
  useQuery({ queryKey: ["aiConfig"], queryFn: () => api.getAiConfig() });

/** Clash 内核：跑没跑、有哪些节点、当前走哪个。播放时主进程会广播让它重取。 */
export const useClashStatus = () =>
  useQuery({ queryKey: ["clash"], queryFn: () => api.getClashStatus() });

/**
 * 任何写操作之后，把受影响的查询标成过期（下次读时重新取）。
 * 模块层也能用：主进程的第一条广播可能早于组件挂载。
 */
export function invalidateQueries(keys: string[][]) {
  for (const key of keys) queryClient.invalidateQueries({ queryKey: key });
}

/** 评分：写完把「访问列表」与「作品」的缓存标过期。 */
export function useSetRating(): UseMutationResult<
  HistoryRecord | null,
  Error,
  { id: string; rating: number }
> {
  return useMutation({
    mutationFn: ({ id, rating }) => api.setRecordRating(id, rating),
    onSuccess: () => invalidateQueries([["records"], ["works"], ["stats"]]),
  });
}
