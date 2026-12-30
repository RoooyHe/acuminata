// Stable API and composition root. Keep SQL, ranking and cross-store writes in their owners.
import { createGateway } from "../modules/gateway/permissions.ts";
import { SettingsStore } from "./settings.ts";
import { SiteStore } from "./sites.ts";
import { WorkStore } from "./works.ts";
import { VisitStore } from "./visits.ts";
import { LibraryStore } from "./library.ts";
import { CandidateStore } from "./candidates.ts";
import { AgentMemoryStore } from "./agent-memory.ts";
import { RecommendationStore } from "./recommendations.ts";
import { BookmarkStore } from "./bookmarks.ts";
import { ReadingListStore } from "./reading-list.ts";
import type {
  ReadingSnapshot,
  ReadingQuery,
  ReadingEdit,
  ReadingEntry,
  ReadingBatch,
} from "../shared/reading-list.ts";
import { DownloadStore } from "./downloads.ts";
import { ProfileStore } from "./profiles.ts";
import { createAdapterHealth } from "../modules/adapters/health.ts";
import { DatabaseLifecycle } from "./lifecycle.ts";
import { AdapterSelection } from "./adapter-selection.ts";
import { createRankingService } from "../modules/recommendations/service.ts";
import { createCatalogOperations } from "./catalog-operations.ts";
class RecordStore {
  readonly dbPath: string;
  broadcast: any;
  private readonly lifecycle = new DatabaseLifecycle();
  private readonly selection: AdapterSelection;
  private ranking!: ReturnType<typeof createRankingService>;
  private catalog!: ReturnType<typeof createCatalogOperations>;
  get db() {
    return this.lifecycle.db;
  }
  get recovered() {
    return this.lifecycle.recovered;
  }
  _localesDir: any;
  _migrationsDir: any;
  private readonly _adapterHealth: ReturnType<typeof createAdapterHealth>;
  private _settings!: SettingsStore;
  private _sites!: SiteStore;
  private _works!: WorkStore;
  private _visits!: VisitStore;
  private _agent!: AgentMemoryStore;
  private _library!: LibraryStore;
  private _candidates!: CandidateStore;
  private _recommendations!: RecommendationStore;
  private _bookmarks!: BookmarkStore;
  private _reading!: ReadingListStore;
  private _downloads!: DownloadStore;
  private _profiles!: ProfileStore;

  /**
   * @param {string} dbPath
   * @param {Function} [broadcast] - (type, payload) => void
   * @param {{adapters?:Array<Object>, adapterDirs?:string|string[]}} [options]
   *        适配器缺省从内置 `adapters/` 目录读；多个目录时后者覆盖前者（用户目录在后）
   */
  constructor(dbPath: string, broadcast?: any, options: any = {}) {
    this.dbPath = dbPath;
    this.broadcast = broadcast || (() => {});
    // 语言包目录：打包后 import.meta.dirname 的深度变了，组合根按 app.getAppPath() 传。
    this._localesDir = options.localesDir;
    // 迁移目录：打包后 import.meta.dirname 的深度变了，组合根按 app.getAppPath() 传。
    this._migrationsDir = options.migrationsDir;
    this.selection = new AdapterSelection(options);
    this._adapterHealth = createAdapterHealth(this.selection.active);
  }
  async init() {
    await this.lifecycle.initialize(this.dbPath, this._migrationsDir, (db) => {
      const adapters = this.selection.active;
      const emit = (type, payload) => this.broadcast(type, payload);

      this._settings = new SettingsStore(db, emit, this._localesDir);
      // 监控列表 = 库里的登记 + 包声明的站点，所以站点要能问到当前这批包。
      this._sites = new SiteStore(db, emit, { packages: () => adapters });
      this._works = new WorkStore(db, { emit, sites: this._sites, adapters });
      this._library = new LibraryStore(db, {
        adapters,
        settings: this._settings,
      });
      this._visits = new VisitStore(db, {
        library: this._library,
        emit,
        sites: this._sites,
        works: this._works,
        settings: this._settings,
        adapters,
        adapterHealth: this._adapterHealth,
      });
      this._agent = new AgentMemoryStore(db, emit);
      this._candidates = new CandidateStore(db, { emit, library: this._library });
      this._recommendations = new RecommendationStore(db, { emit, visits: this._visits });
      this._bookmarks = new BookmarkStore(db, emit);
      this._reading = new ReadingListStore(db, emit);
      this._downloads = new DownloadStore(db, emit);
      this._profiles = new ProfileStore(db, emit);
      this.catalog = createCatalogOperations(db, this._library, this._visits, this._settings, emit);
      this.ranking = createRankingService({
        works: this._works,
        visits: this._visits,
        agent: this._agent,
        library: this._library,
        candidates: this._candidates,
        recommendations: this._recommendations,
        adapters,
      });
      this._downloads.interruptPending();
      this.selection.restore(this._settings);
      this._sites.seedDefaults();
      this._profiles.seedDefaults();
      this._library.migrate(this.getProfiles());
      this._library.mergeHsckHistory(this.getProfiles());
    });
  }
  /** 能力网关（ADR-0019）：授权与审计都落在这个库里，所以由 store 建。 */
  createGateway(options: any = {}) {
    return createGateway(this.db, options);
  }

  /** 关掉连接（退出时调）。 */
  close() {
    this.lifecycle.close();
  }

  /** 写失败（文件被占住、磁盘满）时通知：组合根据此告诉用户「这次没存上」。 */
  onWriteError(fn: any) {
    this.lifecycle.onWriteError(fn);
  }

  export() {
    return this.lifecycle.export();
  }

  backup(dir: string, keep = 5) {
    return this.lifecycle.backup(dir, keep);
  }
  /**
   * 落盘：better-sqlite3 写完即落盘，这里什么都不用做。
   * 保留此方法以兼容旧调用方。
   */
  save() {}

  // ── 浏览器基础：书签 / 下载 / Profile ──────────────────────────────────────

  saveReadingArticle(snapshot: ReadingSnapshot) {
    return this._reading.save(snapshot);
  }
  refreshReadingArticle(id: string, snapshot: ReadingSnapshot) {
    return this._reading.refresh(id, snapshot);
  }
  batchReadingArticles(ids: string[], action: ReadingBatch) {
    return this._reading.batch(ids, action);
  }
  readingEntries(ids?: string[]) {
    return this._reading.entries(ids);
  }
  importReadingEntries(entries: ReadingEntry[]) {
    return this._reading.importEntries(entries);
  }
  getReadingList(query: ReadingQuery) {
    return this._reading.list(query);
  }
  getReadingArticle(id: string) {
    return this._reading.get(id);
  }
  editReadingArticle(id: string, edit: ReadingEdit) {
    return this._reading.edit(id, edit);
  }
  getBookmarks(folder?: string) {
    return this._bookmarks.list(folder);
  }
  addBookmark(entry: any) {
    return this._bookmarks.add(entry);
  }
  importBookmarks(rows: { url: string; title: string; folder: string }[]) {
    return this._bookmarks.importRows(rows);
  }
  updateBookmark(id: string, title: string, folder: string) {
    return this._bookmarks.update(id, title, folder);
  }
  removeBookmark(id: string) {
    return this._bookmarks.remove(id);
  }
  findBookmarkByUrl(url: string) {
    return this._bookmarks.findByUrl(url);
  }
  getDownloads(limit?: number, profileId = "default") {
    return this._downloads.list(limit, profileId);
  }
  getDownload(id: string, profileId: string) {
    return this._downloads.get(id, profileId);
  }
  searchDownloads(profileId: string, search: string, page: number) {
    return this._downloads.search(profileId, search, page);
  }
  /** 内核用：下载开始 / 进度 / 结束。 */
  startDownload(entry: any) {
    return this._downloads.start(entry);
  }
  downloadProgress(id: string, received: number) {
    return this._downloads.progress(id, received);
  }
  finishDownload(id: string, state: string, patch?: any) {
    return this._downloads.finish(id, state, patch);
  }
  removeDownload(id: string, profileId = "default") {
    return this._downloads.remove(id, profileId);
  }
  clearDownloads(profileId = "default") {
    return this._downloads.clear(profileId);
  }
  getProfiles() {
    return this._profiles.list();
  }
  getProfile(id: string) {
    return this._profiles.get(id);
  }
  createProfile(name: string) {
    return this._profiles.create(name);
  }
  removeProfile(id: string) {
    return this._profiles.remove(id);
  }

  // ── Settings ───────────────────────────────────────────────────────────────

  readBrowserData<T>(profileId: string, key: string, fallback: T): T {
    return this._settings.readBrowserData(profileId, key, fallback);
  }

  writeBrowserData(profileId: string, key: string, value: unknown) {
    return this.catalog.writeBrowserData(profileId, key, value);
  }

  getEnabled() {
    return this._settings.getEnabled();
  }
  setEnabled(val) {
    return this._settings.setEnabled(val);
  }
  getLocale() {
    return this._settings.getLocale();
  }
  setLocale(code) {
    return this._settings.setLocale(code);
  }
  getAIConfig() {
    return this._settings.getAIConfig();
  }
  setAIConfig(config) {
    return this._settings.setAIConfig(config);
  }
  getWindowBounds() {
    return this._settings.getWindowBounds();
  }
  saveWindowBounds(b) {
    return this._settings.saveWindowBounds(b);
  }

  // ── Sites ──────────────────────────────────────────────────────────────────

  getAdapters() {
    return this.selection.active;
  }
  private mergeHistory = () => this._library.mergeHsckHistory(this.getProfiles());
  reloadAdapters() {
    return this.selection.reload(this.mergeHistory);
  }
  setAdapterPackageEnabled(file: string, enabled: boolean) {
    this.selection.setEnabled(file, enabled, this._settings, this.mergeHistory);
  }
  getAdapterPackages() {
    return this.selection.getAdapterPackages();
  }
  /** 老库的 records.site 迁移（来源键来自适配器声明的镜像）。 */
  backfillSites() {
    return this._visits.backfillSites();
  }

  getWatchlist() {
    return this._sites.getWatchlist();
  }
  addWatchlist(entry) {
    return this._sites.addWatchlist(entry);
  }
  removeWatchlist(domain) {
    return this._sites.removeWatchlist(domain);
  }
  updateWatchlist(entries) {
    return this._sites.updateWatchlist(entries);
  }
  updateWatchlistRegex(domain, regexFilter, regexTarget) {
    return this._sites.updateWatchlistRegex(domain, regexFilter, regexTarget);
  }

  // ── Works ──────────────────────────────────────────────────────────────────

  getWork(id) {
    return this._works.getWork(id);
  }
  getWorkKeys(workId) {
    return this._works.getWorkKeys(workId);
  }
  findWorksByKeys(keys, min) {
    return this._works.findWorksByKeys(keys, min);
  }
  linkWorkKeys(workId, keys) {
    return this._works.linkWorkKeys(workId, keys);
  }
  recordAmbiguities(workId, keys) {
    return this._works.recordAmbiguities(workId, keys);
  }
  recordWorkVisit(visit) {
    return this._works.recordWorkVisit(visit);
  }
  getWorksPage(page, pageSize, options) {
    return this._works.getWorksPage(page, pageSize, options);
  }
  getWorkRow(workId) {
    return this._works.getWorkRow(workId);
  }
  getWorkDetail(workId) {
    return this._works.getWorkDetail(workId);
  }
  getLocalCopy(workId) {
    return this._works.getLocalCopy(workId);
  }
  markLocalCopy(workId, copy) {
    return this._works.markLocalCopy(workId, copy);
  }
  resolveOpenUrl(url) {
    return this._works.resolveOpenUrl(url);
  }
  getAmbiguousWorks() {
    return this._works.getAmbiguousWorks();
  }
  backfillWorks(options) {
    return this._works.backfillWorks(options);
  }
  reparseWorks(options?: Parameters<WorkStore["reparseWorks"]>[0]) {
    return this._works.reparseWorks(options);
  }

  // ── Visits ─────────────────────────────────────────────────────────────────

  getRecordById(id) {
    return this._visits.getRecordById(id);
  }

  findRestoredVisit(url: string, matchedRule: string, domain: string) {
    return this._visits.findRestoredVisit(url, matchedRule, domain);
  }
  getRecordsPage(page, pageSize, filter, search) {
    return this._visits.getRecordsPage(page, pageSize, filter, search);
  }
  getAllRecords() {
    return this._visits.getAllRecords();
  }
  getStats() {
    return this._visits.getStats();
  }
  searchRecords(query, limit, minScore, domain) {
    return this._visits.searchRecords(query, limit, minScore, domain);
  }
  insertRecord(record, opts) {
    return this._visits.insertRecord(record, opts);
  }
  insertPinnedVisit(record) {
    return this._visits.insertPinnedVisit(record);
  }
  updateRecord(id, updates, opts) {
    return this._visits.updateRecord(id, updates, opts);
  }
  deleteRecords(ids) {
    return this._visits.deleteRecords(ids);
  }
  toggleRecordPin(id, pinned, score) {
    return this._visits.toggleRecordPin(id, pinned, score);
  }
  updateRecordScore(id, score) {
    return this._visits.updateRecordScore(id, score);
  }
  setRecordRating(id, rating) {
    return this._visits.setRecordRating(id, rating);
  }
  clearRecords() {
    return this._visits.clearRecords();
  }
  recordVisit(incoming) {
    return this._visits.recordVisit(incoming);
  }
  getUnattributedPage(page, pageSize, search) {
    return this._visits.getUnattributedPage(page, pageSize, search);
  }
  getUnattributedCount() {
    return this._visits.getUnattributedCount();
  }
  getHealthSnapshot() {
    return this._visits.getHealth();
  }
  /** 一批路径的访问状态（链接状态能力用）。 */
  getVisitStatusByPaths(siteKey, paths) {
    return this.catalog.getVisitStatusByPaths(siteKey, paths);
  }
  reportAdapterWarning(file, message) {
    return this._adapterHealth.warn(file, message);
  }
  extractHighValueRecords() {
    return this._visits.extractHighValueRecords();
  }
  buildDeleteReflectionPrompt(records) {
    return this._visits.buildDeleteReflectionPrompt(records);
  }
  buildRejectReflectionPrompt(rec) {
    return this._visits.buildRejectReflectionPrompt(rec);
  }

  // ── Candidates ─────────────────────────────────────────────────────────────

  indexMetadata() {
    return this.catalog.indexMetadata();
  }
  tagCleaningStats() {
    return this.catalog.tagCleaningStats();
  }
  tagCleaningBatch() {
    return this.catalog.tagCleaningBatch();
  }
  commitCleanTags(rows, results) {
    return this.catalog.commitCleanTags(rows, results);
  }
  metadataStats() {
    return this.catalog.metadataStats();
  }
  metadataBatch() {
    return this.catalog.metadataBatch();
  }
  commitMetadata(batch, items) {
    return this.catalog.commitMetadata(batch, items);
  }
  catalogInsights() {
    return this._candidates.insights();
  }
  getCatalogPage(filter) {
    return this._candidates.catalogPage(filter);
  }

  mirrorSamples(domains: string[]) {
    return this._candidates.mirrorSamples(domains);
  }
  matchesCatalogTitle(url, title) {
    return this.catalog.matchesCatalogTitle(url, title);
  }

  editCatalog(url, patch) {
    return this.catalog.editCatalog(url, patch);
  }
  getCandidates(limit?: number) {
    return this._candidates.getCandidates(limit);
  }
  catalogSize() {
    return this._candidates.catalogSize();
  }
  mergeCatalogPage(payload, checkpoint) {
    return this._candidates.mergeCatalogPage(payload, checkpoint);
  }
  importCandidates(payload) {
    return this._candidates.importCandidates(payload);
  }
  removeCandidate(id) {
    return this._candidates.removeCandidate(id);
  }
  clearCandidates() {
    return this._candidates.clearCandidates();
  }

  // ── Recommendations ────────────────────────────────────────────────────────

  rankInBackground(metadata?: any) {
    return this.ranking.rankInBackground(metadata);
  }
  rankCandidates(metadata?: any) {
    return this.ranking.rankCandidates(metadata);
  }
  rankWithAgent(providers) {
    return this.ranking.rankWithAgent(providers);
  }
  getRecommendations(limit) {
    return this._recommendations.getRecommendations(limit);
  }
  rejectRecommendation(id) {
    return this._recommendations.rejectRecommendation(id);
  }
  acceptRecommendation(id) {
    return this._recommendations.acceptRecommendation(id);
  }
  clearRecommendations() {
    return this._recommendations.clearRecommendations();
  }

  // ── Agent memory ───────────────────────────────────────────────────────────

  createConversation(type, systemPrompt) {
    return this._agent.createConversation(type, systemPrompt);
  }
  completeConversation(id, summary) {
    return this._agent.completeConversation(id, summary);
  }
  insertMessage(...args: Parameters<AgentMemoryStore["insertMessage"]>) {
    return this._agent.insertMessage(...args);
  }
  getConversationMessages(id) {
    return this._agent.getMessages(id);
  }
  upsertMemory(...args: Parameters<AgentMemoryStore["upsertMemory"]>) {
    return this._agent.upsertMemory(...args);
  }
  getMemoriesByType(type) {
    return this._agent.getMemoriesByType(type);
  }
  getAllMemories() {
    return this._agent.getAllMemories();
  }
  buildAgentProfile() {
    return this._agent.buildAgentProfile();
  }
  insertPendingAction(conversationId, toolName, args) {
    return this._agent.insertPendingAction(conversationId, toolName, args);
  }
  insertPendingActions(conversationId, actions) {
    return this._agent.insertPendingActions(conversationId, actions);
  }
  getPendingActions() {
    return this._agent.getPendingActions();
  }
  resolvePendingAction(id, status) {
    return this._agent.resolvePendingAction(id, status);
  }
  resolvePendingActions(ids, status) {
    return this._agent.resolvePendingActions(ids, status);
  }

  // ── Read-only agent view ───────────────────────────────────────────────────

  getAgentReadStore() {
    return {
      searchRecords: (...a: Parameters<VisitStore["searchRecords"]>) =>
        this._visits.searchRecords(...a),
      getRecordDetails: (id) => this._visits.getRecordById(id),
      getStatistics: () => this._visits.getStats(),
      getRecommendations: (status, limit) => this._recommendations.list(status, limit),
      getWatchlist: () => this._sites.getWatchlist(),
      getAgentProfile: () => this._agent.buildAgentProfile(),
    };
  }

  // Named write operations the agent tools may use. Deliberately narrow: the
  // only way in is these named operations; there is no SQL handle here.
  getAgentWriteStore() {
    return {
      rankInBackground: () => this.rankInBackground(),
      // agent 新建的访问走访问写入路径本身，不是它的副本。
      recordVisit: (incoming) => this._visits.recordVisit(incoming),
      deleteRecords: (ids) => this._visits.deleteRecords(ids),
      updateWatchlistRegex: (d, f, t) => this._sites.updateWatchlistRegex(d, f, t),
      updateRecordScore: (id, score) => this._visits.updateRecordScore(id, score),
    };
  }

  // ── Test-only SQL helpers ──────────────────────────────────────────────────
  // Kept so white-box tests can seed/assert rows. The composition root and IPC
  // layer must not use them (test/store-encapsulation.test.js enforces that).

  _dbAll(sql, params = []) {
    return this.db.all(sql, params);
  }
  _dbGet(sql, params = []) {
    return this.db.get(sql, params);
  }
  _dbRun(sql, params = []) {
    return this.db.run(sql, params);
  }
  _dbGetScalar(sql, params = []) {
    return this.db.scalar(sql, params);
  }
}

export { RecordStore };
