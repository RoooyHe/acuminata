// RecordStore — composition root and stable facade for the domain stores.
// No IPC, no WebSocket, no Electron. It owns the SQLite handle and the lifecycle
// (open → schema → seed → dirty/export) and wires the domains together:
//
//   settings        设置（含窗口位置、语言、AI 配置）
//   sites           站点（watchlist / 正则规则；镜像由适配器声明）
//   works           作品（身份键、跨站融合、计分、回填）
//   visits          访问（记录、统计、写入路径 recordVisit）
//   candidates      候选（列表页抓来还没排的条目）
//   agent           agent 对话 / 记忆 / 待审批动作 / 画像
//   recommendations 推荐
//
// Each domain module owns its tables (schema.ts + drizzle/ 下的迁移);
// modules whose reads span another domain take that domain as a collaborator
// (works reads records; visits reads sites + works; recommendations writes via visits).

import fs from "fs";
import path from "path";
import { queue, saveTags } from "./store/tag-cleaning.ts";
import { openDatabase } from "./store/db.ts";
import { createGateway } from "./gateway.ts";
import { SettingsStore } from "./store/settings.ts";
import { SiteStore } from "./store/sites.ts";
import { WorkStore } from "./store/works.ts";
import { VisitStore } from "./store/visits.ts";
import { LibraryStore } from "./store/library.ts";
import { CandidateStore } from "./store/candidates.ts";
import { AgentMemoryStore } from "./store/agent-memory.ts";
import { RecommendationStore } from "./store/recommendations.ts";
import { BookmarkStore } from "./store/bookmarks.ts";
import { DownloadStore } from "./store/downloads.ts";
import { ProfileStore } from "./store/profiles.ts";
import { siteKeyFor, mirrorGroupFor } from "./cluster.ts";
import { rerank } from "./analysis-pipeline.ts";
import { rank, compareRank, buildProfile } from "./rank.ts";
import { loadAdapters } from "./adapters.ts";
import { describePackage } from "./capabilities.ts";
import { createAdapterHealth } from "./adapter-health.ts";

class RecordStore {
  dbPath: any;
  broadcast: any;
  db: any;
  _adapterDirs: any;
  _localesDir: any;
  _migrationsDir: any;
  _fixedAdapters: any;
  _adapters: any;
  _adapterCatalog: any[];
  _disabledPackages = new Set<string>();
  _adapterHealth: any;
  _settings: any;
  _sites: any;
  _works: any;
  _visits: any;
  _agent: any;
  _library!: LibraryStore;
  _candidates: any;
  _recommendations: any;
  _bookmarks: any;
  _downloads: any;
  _profiles: any;
  recovered: any;
  pendingSave: any;

  /**
   * @param {string} dbPath
   * @param {Function} [broadcast] - (type, payload) => void
   * @param {{adapters?:Array<Object>, adapterDirs?:string|string[]}} [options]
   *        适配器缺省从内置 `adapters/` 目录读；多个目录时后者覆盖前者（用户目录在后）
   */
  constructor(dbPath: any, broadcast?: any, options: any = {}) {
    this.dbPath = dbPath;
    this.broadcast = broadcast || (() => {});
    this.db = null;
    // 适配器只在启动时读一次：写入路径与站点页采集共用这一份。
    this._adapterDirs = options.adapterDirs;
    // 语言包目录：打包后 import.meta.dirname 的深度变了，组合根按 app.getAppPath() 传。
    this._localesDir = options.localesDir;
    // 迁移目录：打包后 import.meta.dirname 的深度变了，组合根按 app.getAppPath() 传。
    this._migrationsDir = options.migrationsDir;
    this._fixedAdapters = options.adapters || null;
    this._adapterCatalog = this._fixedAdapters || loadAdapters(options.adapterDirs);
    this._adapters = [...this._adapterCatalog];
    // 健康度的计数器由访问写入路径维护，随那唯一一条访问广播一起推给客户端。
    this._adapterHealth = createAdapterHealth(this._adapters);
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  async init() {
    this.db = await openDatabase(this.dbPath);
    // 原来的库文件读不出来时被挪走了，备份路径在这里；启动时据此报给用户。
    this.recovered = this.db.recovered;
    const emit = (type, payload) => this.broadcast(type, payload);

    this._settings = new SettingsStore(this.db, emit, this._localesDir);
    // 监控列表 = 库里的登记 + 包声明的站点，所以站点要能问到当前这批包。
    this._sites = new SiteStore(this.db, emit, { packages: () => this._adapters });
    this._works = new WorkStore(this.db, { emit, sites: this._sites, adapters: this._adapters });
    this._library = new LibraryStore(this.db, {
      adapters: this._adapters,
      settings: this._settings,
    });
    this._visits = new VisitStore(this.db, {
      library: this._library,
      emit,
      sites: this._sites,
      works: this._works,
      settings: this._settings,
      adapters: this._adapters,
      adapterHealth: this._adapterHealth,
    });
    this._agent = new AgentMemoryStore(this.db, emit);
    this._candidates = new CandidateStore(this.db, { emit, library: this._library });
    this._recommendations = new RecommendationStore(this.db, { emit, visits: this._visits });
    this._bookmarks = new BookmarkStore(this.db, emit);
    this._downloads = new DownloadStore(this.db, emit);
    this._profiles = new ProfileStore(this.db, emit);

    this.db.migrate(this._migrationsDir);
    this._downloads.interruptPending();
    this._disabledPackages = new Set(this.readBrowserData("default", "disabledPackages", []));
    this.applyAdapterSelection();
    this._sites.seedDefaults();
    this._profiles.seedDefaults();
    this._library.migrate(this.getProfiles());
    this._library.mergeHsckHistory(this.getProfiles());
  }
  /** 能力网关（ADR-0019）：授权与审计都落在这个库里，所以由 store 建。 */
  createGateway(options: any = {}) {
    return createGateway(this.db, options);
  }

  /** 关掉连接（退出时调）。 */
  close() {
    this.db.close();
  }

  /** 写失败（文件被占住、磁盘满）时通知：组合根据此告诉用户「这次没存上」。 */
  onWriteError(fn: any) {
    this.db.onWriteError(fn);
  }

  export() {
    return this.db.export();
  }

  /**
   * 备份：把当前库整份写到 `dir`，只留最近 `keep` 份。
   * 导出的是内存里这一份（比磁盘上的新），所以刚写的访问也在备份里。
   */
  backup(dir: string, keep = 5) {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(dir, `tracker-${stamp}.db`);
    fs.writeFileSync(file, Buffer.from(this.db.export()));
    const stale = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith("tracker-") && f.endsWith(".db") && f !== path.basename(file))
      .sort()
      .reverse()
      .slice(keep - 1);
    for (const f of stale) fs.unlinkSync(path.join(dir, f));
    return file;
  }

  /**
   * 落盘：better-sqlite3 写完即落盘，这里什么都不用做。
   * 留着这个方法是因为调用方（主进程的防抖保存、测试）还在调它。
   */
  save() {}

  // ── 浏览器基础：书签 / 下载 / Profile ──────────────────────────────────────

  getBookmarks(folder?: string) {
    return this._bookmarks.list(folder);
  }
  addBookmark(entry: any) {
    return this._bookmarks.add(entry);
  }
  removeBookmark(id: string) {
    return this._bookmarks.remove(id);
  }
  findBookmarkByUrl(url: string) {
    return this._bookmarks.findByUrl(url);
  }
  getDownloads(limit?: number) {
    return this._downloads.list(limit);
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
  removeDownload(id: string) {
    return this._downloads.remove(id);
  }
  clearDownloads() {
    return this._downloads.clear();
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
    this._settings.writeBrowserData(profileId, key, value);
    if (key === "playback" && Array.isArray(value) && value.length)
      this._library.playback(value[0], profileId);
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

  /** 适配器（内置 + 用户目录）。写路径与站点页采集共用它们。 */
  getAdapters() {
    return this._adapters;
  }

  /**
   * 重新读一遍适配器目录（设置页加载了 .ata 包之后）。
   * 站点页每次都问 `getAdapters()`，所以重载完立即生效。
   */
  reloadAdapters() {
    if (!this._fixedAdapters) {
      // 就地换内容：写入路径与健康度拿的是这同一个数组，换引用它们就停在旧包上了。
      this._adapterCatalog = loadAdapters(this._adapterDirs);
      this.applyAdapterSelection();
      this._library.mergeHsckHistory(this.getProfiles());
    }
    return this._adapters;
  }

  private applyAdapterSelection() {
    const enabled = this._adapterCatalog.filter(
      (pkg) => pkg.format !== "ata" || !this._disabledPackages.has(pkg.file),
    );
    this._adapters.splice(0, this._adapters.length, ...enabled);
  }

  setAdapterPackageEnabled(file: string, enabled: boolean) {
    if (!this._adapterCatalog.some((pkg) => pkg.file === file && pkg.format === "ata")) {
      throw new Error("找不到 .ata 包");
    }
    const next = new Set(this._disabledPackages);
    if (enabled) next.delete(file);
    else next.add(file);
    this.writeBrowserData("default", "disabledPackages", [...next]);
    this._disabledPackages = next;
    this.applyAdapterSelection();
    if(enabled)this._library.mergeHsckHistory(this.getProfiles());
  }

  /** 给界面看的包摘要（名称、来源、调用了哪些能力）。 */
  getAdapterPackages() {
    return this._adapterCatalog.map((pkg) => ({
      ...describePackage(pkg),
      enabled: pkg.format !== "ata" || !this._disabledPackages.has(pkg.file),
    }));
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
  reparseWorks(options) {
    return this._works.reparseWorks(options);
  }

  // ── Visits ─────────────────────────────────────────────────────────────────

  getRecordById(id) {
    return this._visits.getRecordById(id);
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
    return this._library.statuses(
      siteKey,
      paths,
      this._visits.getVisitStatusByPaths(siteKey, paths),
    );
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

  indexMetadata(){
    const count=this._library.metadataStore.backfill();
    if(count)this.broadcast("catalogUpdated",{});
    return count;
  }
  tagCleaningStats(){
    const {rows, ...stats}=queue(this._library.metadataStore,true);
    return stats;
  }
  tagCleaningBatch(){return queue(this._library.metadataStore).rows}
  commitCleanTags(rows,results){
    const filled=saveTags(this._library.metadataStore,rows,results);
    if(filled)this.broadcast("catalogUpdated",{});
    return filled;
  }
  metadataStats(){return this._library.metadataStore.stats()}
  metadataBatch(){return this._library.metadataStore.batch()}
  commitMetadata(batch,items){
    const changed=this._library.metadataStore.commit(batch,items);
    if(changed)this.broadcast("catalogUpdated",{});
    return changed;
  }

  catalogInsights() {
    return this._candidates.insights();
  }
  getCatalogPage(filter) {
    return this._candidates.catalogPage(filter);
  }

  mirrorSamples(domains:string[]) {
    return this._candidates.mirrorSamples(domains);
  }
  matchesCatalogTitle(url, title) {
    const row = this._library.find(this._library.identity(url));
    return !!row?.title && row.title.trim() === String(title).trim();
  }

  editCatalog(url, patch) {
    const changed = this.db.orm.transaction(() => {
      this._library.edit(url, patch);
      if (patch.rating === undefined) return [];
      return this._library
        .relatedRecords(url)
        .map((row) =>
          this._visits.updateRecord(
            row.id,
            { rating: patch.rating, updatedAt: Date.now() },
            { emit: false },
          ),
        );
    });
    for (const record of changed) this.broadcast("recordUpdated", { record });
    this.broadcast("catalogUpdated", { url });
    return true;
  }

  getCandidates(limit) {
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

  /**
   * 排序：把候选排成推荐（issue #31）。走的是「画像 → rank() → 替换未裁决推荐」
   * 这一条通道，排序本身是纯函数（agent/rank.js），这里只负责把库里的事实取出来。
   * 排序可重跑，所以替掉的是尚未裁决的那批。
   * @param {Object} [metadata] 按候选地址给出的元数据（ADR-0008）；取不到就没有
   * @returns {number} 写出的推荐条数
   */
  private rankingContext(metadata) {
    const keys = this._works.listAllWorkKeys();
    const profile = buildProfile({
      works: this._works.listScoredWorks(),
      keys,
      sites: this._visits.getSiteAffinity(),
      memories: this._agent.getAllMemories(),
    });
    // Opening a mirror and rating it must also affect candidates on the current domain.
    const seenUrls = new Set<string>();
    const preferences = new Map<string, number>();
    for (const visit of this._visits.rankingVisits()) {
      if (seenUrls.has(visit.url)) continue;
      const urls = new Set<string>([visit.url]);
      try {
        const link = new URL(visit.url);
        for (const domain of mirrorGroupFor(visit.matchedRule, this._adapters)) {
          link.hostname = domain;
          urls.add(link.href);
        }
      } catch {
        /* keep legacy URLs verbatim */
      }
      for (const url of urls) seenUrls.add(url);
    }
    const interests = new Map<string, number>();
    for (const item of this._candidates.ratedEntries()) {
      if (item.rating === 3) continue;
      const weight = item.rating - 3;
      for (const { category } of this._candidates.categoriesFor([item.url])) {
        const key = JSON.stringify([siteKeyFor(item.domain, this._adapters), category]);
        preferences.set(key, (preferences.get(key) || 0) + weight);
      }
      for (const kind of ["authors", "tags"])
        for (const value of item[kind]) {
          const key = JSON.stringify([kind, value]);
          interests.set(key, (interests.get(key) || 0) + weight);
        }
    }
    const declined = new Set(
      this._recommendations.list(-1, 10000).map((r) => this._library.identity(r.url)),
    );
    const allowed = (url) => !declined.has(this._library.identity(url));
    return {profile, options:{
      seenUrls,
      preferences,
      interests,
      allowed,
      adapters: this._adapters,
      seenKeys: keys.map((k) => `${k.kind}:${k.value}`),
      metadata: metadata || {},
    }};
  }

  private rankedPool(metadata) {
    const {profile,options}=this.rankingContext(metadata);
    return rank(this._candidates.rankingPool(),profile,options);
  }

  private async rankedBatches(metadata) {
    const {profile,options}=this.rankingContext(metadata);
    const best:any[]=[];
    for(const batch of this._candidates.rankingBatches()) {
      best.push(...rank(batch,profile,options));
      best.sort(compareRank);
      if(best.length>50) best.length=50;
      // Close each SQLite iterator before allowing playback and sync writes.
      await new Promise<void>(resolve=>setImmediate(resolve));
    }
    return best;
  }

  async rankInBackground(metadata?:any){
    return this._recommendations.replacePending(await this.rankedBatches(metadata));
  }

  rankCandidates(metadata?: any) {
    return this._recommendations.replacePending(this.rankedPool(metadata));
  }

  async rankWithAgent(providers) {
    const original = await this.rankedBatches({});
    if (!original.length) return { count: this._recommendations.replacePending([]), model: false };
    const order = await rerank(providers, original);
    const current = await this.rankedBatches({});
    if (
      !order ||
      original.length !== current.length ||
      original.some((r, i) => r.url !== current[i].url || r.score !== current[i].score)
    )
      return { count: this._recommendations.replacePending(current), model: false };
    const rows = order.map((id, i) => ({ ...current[id], score: order.length - i }));
    return { count: this._recommendations.replacePending(rows), model: true };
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
  insertMessage(...args) {
    return this._agent.insertMessage(...args);
  }
  getConversationMessages(id) {
    return this._agent.getMessages(id);
  }
  upsertMemory(...args) {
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
      searchRecords: (...a) => this._visits.searchRecords(...a),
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
