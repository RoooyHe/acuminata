// Visits domain: `records` is a visit event (CONTEXT.md: 访问). This module owns
// the whole write path — 列表页丢弃 → 闸门 → 身份键 → 同组同路径去重 → 当日计分 → 作品归属 → 落库 —
// in one call, `recordVisit`, so the order stays testable (docs/adr/0002/0003/0005).
// It reads sites (watchlist/rules), works (attribution) and the adapters (list pages) as
// collaborators. Testable with records + watchlist + works tables.

import {
  isRepeatVisit,
  computeDailyScore,
  resolveGroup,
  workPath,
  matchesRegex,
  identityKeysFor,
  siteKeyFor,
  mirrorGroupFor,
} from "../modules/works/cluster.ts";
import {
  buildDeleteReflectionPrompt as buildDeletePrompt,
  buildRejectReflectionPrompt as buildRejectPrompt,
} from "../modules/agent/prompts.ts";
import { isListPageUrl } from "../modules/adapters/parser.ts";

import { uuid, now } from "./ids.ts";
import { toJson } from "./json-column.ts";
import { and, or, eq, gt, gte, desc, like, inArray, isNull, sql } from "drizzle-orm";
import { records } from "./schema.ts";

/**
 * 搜索条件。3 个字符以上走 FTS5（`records_fts`，trigram 分词 = 子串匹配，比 LIKE 快得多）；
 * 更短的走 LIKE——trigram 至少要 3 个字符才建得出索引。
 */
function searchCondition(query: string) {
  const q = query.trim();
  if (q.length >= 3) {
    // 整串当一个短语；FTS5 里双引号要写成两个。
    const phrase = `"${q.replace(/"/g, '""')}"`;
    return sql`records.rowid IN (SELECT rowid FROM records_fts WHERE records_fts MATCH ${phrase})`;
  }
  const like_ = `%${q}%`;
  return or(like(records.title, like_), like(records.url, like_), like(records.matchedRule, like_));
}

class VisitStore {
  adapterHealth: any;
  adapters: any;
  db: any;
  emit: any;
  settings: any;
  sites: any;
  works: any;

  library: any;
  constructor(
    db: any,
    { emit, sites, works, settings, adapters, adapterHealth, library }: any = {},
  ) {
    this.library = library;
    this.db = db;
    this.emit = emit || (() => {});
    this.sites = sites;
    this.works = works;
    this.settings = settings;
    this.adapters = adapters;
    // 适配器健康度的计数器由 RecordStore 注入（没有时所有健康度相关调用都是空操作）。
    this.adapterHealth = adapterHealth || null;
  }
  // ── Read ──────────────────────────────────────────────────────────────────

  getRecordById(id: string) {
    return this.db.orm.select().from(records).where(eq(records.id, id)).get() || null;
  }

  // 恢复页面只关联原有访问，不更新访问时间、评分或作品归属。
  findRestoredVisit(url: string, matchedRule: string, domain: string) {
    const group = resolveGroup(matchedRule, domain, this.sites.getWatchlist(), this.adapters);
    return this._findVisitByPath(group.domains, workPath(url, this.adapters));
  }

  getRecordsPage(page: number, pageSize: number, filter: string, search = "") {
    const offset = (page - 1) * pageSize;
    const conditions: any[] = [];

    if (filter === "pinned") {
      conditions.push(eq(records.pinned, 1));
    } else if (filter === "rated") {
      conditions.push(gt(records.rating, 0));
    } else if (filter && filter !== "all") {
      const rules = this.sites.rulesFor(filter);
      if (rules) conditions.push(inArray(records.matchedRule, rules));
    }

    const query = (search || "").trim();
    if (query) conditions.push(searchCondition(query));

    const where = conditions.length ? and(...conditions) : undefined;
    const total = this.db.orm
      .select({ total: sql`COUNT(*)`.as("total") })
      .from(records)
      .where(where)
      .get().total;
    const rows = this.db.orm
      .select()
      .from(records)
      .where(where)
      .orderBy(desc(records.timestamp))
      .limit(pageSize)
      .offset(offset)
      .all();
    return { records: rows, total, page, pageSize };
  }

  getAllRecords() {
    return this.db.orm.select().from(records).orderBy(desc(records.timestamp)).all();
  }

  getStats() {
    const total = this.db.orm
      .select({ total: sql`COUNT(*)`.as("total") })
      .from(records)
      .get().total;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const today = this.db.orm
      .select({ count: sql`COUNT(*)`.as("count") })
      .from(records)
      .where(gte(records.timestamp, todayStart.getTime()))
      .get().count;

    const domainRows = this.db.orm
      .select({ matchedRule: records.matchedRule, count: sql`COUNT(*)`.as("count") })
      .from(records)
      .groupBy(records.matchedRule)
      .orderBy(desc(sql`COUNT(*)`))
      .all();

    const watchlist = this.sites.getWatchlist();
    const ruleToLabel = {};
    watchlist.forEach((w) => {
      ruleToLabel[w.domain] = w.label || w.domain;
    });

    const domainCounts = {};
    let topDomain = null;
    let topDomainCount = 0;

    for (const r of domainRows) {
      const label = ruleToLabel[r.matchedRule] || r.matchedRule;
      domainCounts[label] = (domainCounts[label] || 0) + r.count;
      if (!topDomain || domainCounts[label] > topDomainCount) {
        topDomain = label;
        topDomainCount = domainCounts[label];
      }
    }

    // 站点数按镜像组算：同一站点的镜像只算一个（#29）。
    const uniqueSites = new Set(watchlist.map((w) => siteKeyFor(w.domain, this.adapters))).size;

    return {
      total,
      today,
      sites: uniqueSites,
      enabled: this.settings ? this.settings.getEnabled() : true,
      domainCounts,
      topDomain,
      topDomainCount,
    };
  }

  /**
   * 兴趣画像用：按来源（适配器声明的镜像组的规范域名，老库退回 matchedRule）
   * 统计访问次数。同一站点的镜像算一个来源，与 works 的来源聚合同一把钥匙。
   * @returns {Array<{site:string, visits:number}>}
   */
  getSiteAffinity() {
    const source = sql`COALESCE(${records.site}, ${records.matchedRule})`;
    return this.db.orm
      .select({ site: source.as("site"), visits: sql`COUNT(*)`.as("visits") })
      .from(records)
      .groupBy(source)
      .orderBy(desc(sql`COUNT(*)`))
      .all();
  }

  searchRecords(query, limit = 50, minScore = 0, domain = "") {
    const conditions: any[] = [searchCondition(query), gte(records.score, minScore)];
    if (domain) conditions.push(eq(records.matchedRule, domain));
    return this.db.orm
      .select({
        id: records.id,
        url: records.url,
        title: records.title,
        domain: records.domain,
        matchedRule: records.matchedRule,
        timestamp: records.timestamp,
        pinned: records.pinned,
        score: records.score,
      })
      .from(records)
      .where(and(...conditions))
      .orderBy(desc(records.timestamp))
      .limit(Math.min(limit, 200))
      .all();
  }

  /**
   * 未归属访问：认不出作品的访问（workId IS NULL）。
   * 这是降级路径的可见化——它们照常留在 records 里，只是一条都没归到作品。
   * 聚合走 SQL：只读一页，不把全部记录读进内存。
   * @param {number} page 1 起
   * @param {number} pageSize
   * @param {string} [search] 匹配标题 / URL / 站点
   * @returns {{ records: Array<Object>, total: number, page: number, pageSize: number }}
   */
  getUnattributedPage(page = 1, pageSize = 100, search = "") {
    const offset = (page - 1) * pageSize;
    const q = (search || "").trim();
    const conditions: any[] = [isNull(records.workId)];
    if (q) conditions.push(searchCondition(q));
    const where = and(...conditions);
    const total = this.db.orm
      .select({ total: sql`COUNT(*)`.as("total") })
      .from(records)
      .where(where)
      .get().total;
    const rows = this.db.orm
      .select()
      .from(records)
      .where(where)
      .orderBy(desc(records.timestamp))
      .limit(pageSize)
      .offset(offset)
      .all();
    return { records: rows, total, page, pageSize };
  }

  rankingVisits() {
    return this.db.iterateRows(
      this.db.orm
        .select({ url: records.url, matchedRule: records.matchedRule, rating: records.rating })
        .from(records)
        .orderBy(desc(records.timestamp)),
    );
  }

  /**
   * 一批路径的访问状态：看没看过、几颗星。
   *
   * 比对用的是写入路径那把钥匙：**同组同路径**（镜像算同一个来源）。路径相同
   * 就是同一次访问，因此这里答的是「这个链接我们打开过没有」。
   * @param {string} siteKey 站点组的规范键（镜像组的第一个域名）
   * @param {Array<string>} paths
   * @returns {Object<string,{watched:boolean,rating:number}>}
   */
  getVisitStatusByPaths(siteKey: string, paths: any) {
    /** @type {Map<string,number>} 路径 → 最近一次访问的评分 */
    const byPath = new Map();
    if (siteKey) {
      const rows = this.db.orm
        .select({ url: records.url, rating: records.rating })
        .from(records)
        .where(inArray(records.matchedRule, mirrorGroupFor(siteKey, this.adapters)))
        .orderBy(desc(records.timestamp))
        .all();
      for (const row of rows) {
        const path = workPath(row.url,this.adapters);
        // 按时间倒序取：第一次见到的就是最近一次访问。
        if (!byPath.has(path)) byPath.set(path, row.rating || 0);
      }
    }
    const out = {};
    for (const path of paths || []) {
      const key = workPath("https://"+siteKey+path,this.adapters);
      const watched = byPath.has(key);
      out[path] = { watched, rating: watched ? byPath.get(key) : 0 };
    }
    return out;
  }

  /** 未归属访问的总数（作品视图的「未归类」分组要显示它）。 */
  getUnattributedCount() {
    return this.db.orm
      .select({ total: sql`COUNT(*)`.as("total") })
      .from(records)
      .where(isNull(records.workId))
      .get().total;
  }

  /**
   * 健康度快照：未归属数 + 每适配器命中情况 + 歧义作品。与 `works:health` IPC 同形，
   * 供渲染层与这次访问的广播共用一段就地更新。
   */
  getHealth() {
    return {
      unattributedCount: this.getUnattributedCount(),
      adapters: this.adapterHealth ? this.adapterHealth.snapshot() : [],
      ambiguousWorks: this.works.getAmbiguousWorks(),
    };
  }

  /** 一次访问记一次适配器健康度（列表页不算：它是适配器声明过的正常页面）。 */
  _noteHealth(result, domain) {
    if (this.adapterHealth) this.adapterHealth.noteVisit(result, domain);
  }

  /**
   * 给老库的访问补上 `site`（来源键）：建库时还没有这一列。
   * 按当前适配器声明的镜像算一次，以后镜像改版靠 `reparseWorks` 重算。
   * @returns {number} 补写条数
   */
  backfillSites() {
    const rows = this.db.orm
      .select({ id: records.id, domain: records.domain, matchedRule: records.matchedRule })
      .from(records)
      .where(isNull(records.site))
      .all();
    for (const row of rows) {
      this.db.write(
        this.db.orm
          .update(records)
          .set({ site: siteKeyFor(row.matchedRule || row.domain, this.adapters) })
          .where(eq(records.id, row.id)),
      );
    }
    return rows.length;
  }

  extractHighValueRecords() {
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    let rows = this.db.orm
      .select()
      .from(records)
      .where(
        and(or(eq(records.pinned, 1), gt(records.score, 0)), gte(records.timestamp, thirtyDaysAgo)),
      )
      .orderBy(desc(records.score), desc(records.timestamp))
      .limit(50)
      .all();
    if (rows.length < 10) {
      rows = this.db.orm
        .select()
        .from(records)
        .where(gte(records.timestamp, thirtyDaysAgo))
        .orderBy(desc(records.pinned), desc(records.score), desc(records.timestamp))
        .limit(50)
        .all();
    }
    return rows;
  }

  _keptSample() {
    return this.db.orm
      .select()
      .from(records)
      .where(eq(records.pinned, 1))
      .orderBy(desc(records.score), desc(records.timestamp))
      .limit(20)
      .all();
  }

  buildDeleteReflectionPrompt(deletedRecords) {
    return buildDeletePrompt(deletedRecords, this._keptSample());
  }

  buildRejectReflectionPrompt(rejectedRec) {
    return buildRejectPrompt(rejectedRec, this._keptSample());
  }

  // ── Write ─────────────────────────────────────────────────────────────────

  insertRecord(record: any, opts: any = {}) {
    const nowTs = now();
    this.db.write(
      this.db.orm.insert(records).values({
        id: record.id,
        url: record.url,
        title: record.title || "",
        domain: record.domain,
        site: record.site || siteKeyFor(record.domain, this.adapters),
        matchedRule: record.matchedRule,
        tabId: record.tabId || 0,
        timestamp: record.timestamp || nowTs,
        pinned: 0,
        score: null,
        createdAt: nowTs,
        updatedAt: null,
        favIconUrl: record.favIconUrl || "",
        description: record.description || "",
        ogImage: record.ogImage || "",
        workId: record.workId || null,
        rating: record.rating || 0,
        edition: record.edition || "",
        dwellTime: record.dwellTime || 0,
        pageSignature: toJson(record.pageSignature, "[]"),
        pageFields: toJson(record.pageFields, "{}"),
      }),
    );
    const full = this.getRecordById(record.id);
    // 广播形状与渲染进程的约定一致：记录在 record 字段下。
    // recordVisit 会压掉这次广播，改发一条带作品与统计的（见方法末尾）。
    if (opts.emit !== false) this.emit("recordAdded", { record: full });
    return full;
  }

  /**
   * 接受一条推荐 = 落一条已钉住、记 1 分的访问。它不走浏览器上报那条通道
   * （没有适配器、也没有身份键），所以单独一个具名写入。
   */
  insertPinnedVisit(record: any) {
    const nowTs = now();
    this.db.write(
      this.db.orm.insert(records).values({
        id: record.id,
        url: record.url,
        title: record.title,
        domain: record.domain,
        site: record.site || siteKeyFor(record.domain, this.adapters),
        matchedRule: record.matchedRule,
        tabId: record.tabId,
        timestamp: record.timestamp,
        pinned: 1,
        score: 1,
        createdAt: nowTs,
        updatedAt: nowTs,
        favIconUrl: "",
        description: "",
        ogImage: "",
      }),
    );
    const full = this.getRecordById(record.id);
    this.emit("recordAdded", { record: full });
    return full;
  }

  updateRecord(id: string, updates: any, opts: any = {}) {
    this.db.write(this.db.orm.update(records).set(updates).where(eq(records.id, id)));
    const record = this.getRecordById(id);
    if (record && opts.emit !== false) this.emit("recordUpdated", { record });
    return record;
  }

  deleteRecords(ids: any) {
    if (!ids || ids.length === 0) return 0;
    const deleted = this.db.orm.select().from(records).where(inArray(records.id, ids)).all();
    this.db.write(this.db.orm.delete(records).where(inArray(records.id, ids)));
    this.works.sweepOrphans();
    this.emit("recordsCleared");
    return { deletedCount: deleted.length, deletedRecords: deleted };
  }

  toggleRecordPin(id: string, pinned: any, score: any) {
    this.db.write(
      this.db.orm
        .update(records)
        .set({ pinned: pinned ? 1 : 0, score, updatedAt: now() })
        .where(eq(records.id, id)),
    );
    const record = this.getRecordById(id);
    if (record) this.emit("recordUpdated", { record });
    return record;
  }

  /**
   * 用户给一条访问打分（1–5 星，0 = 清掉）。评分记在访问上，不改作品分。
   * @param {string} id
   * @param {number} rating
   * @returns {Object|null} 更新后的访问行
   */
  setRecordRating(id: string, rating: any) {
    const value = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    const row = this.getRecordById(id);
    if (!row) return null;
    const record = this.db.orm.transaction(() => {
      if (this.library) this.library.rate(this.library.identity(row.url), value);
      return this.updateRecord(id, { rating: value, updatedAt: now() }, { emit: false });
    });
    this.emit("recordUpdated", { record });
    return record;
  }

  /** Set one record's score. Returns the updated row, or null if unknown. */
  updateRecordScore(id: string, score: any) {
    this.db.write(
      this.db.orm.update(records).set({ score, updatedAt: now() }).where(eq(records.id, id)),
    );
    const record = this.getRecordById(id);
    if (record) this.emit("recordUpdated", { record });
    return record;
  }

  clearRecords() {
    this.db.write(this.db.orm.delete(records));
    this.works.sweepOrphans();
    this.emit("recordsCleared");
  }

  // ── 写入路径：一条访问走一条通道 ──────────────────────────────────────────

  /**
   * 一条来访的访问，从「这一页算不算作品」到「它属于哪部作品」，一次判完：
   *
   *   列表页 → 闸门 → 作品身份键 → 同组同路径去重 → 当日计分 → 作品归属 → 落库
   *
   * 这是访问写入路径的**唯一入口**（docs/adr/0002：判定在写入时做出并落库，只做一次）。
   * 链路上有两层意义不同的去重与计分，都在这一个方法里：
   *   - 访问层：`records` 是访问事件。同一组（适配器声明为镜像的域名）里路径相同的
   *     两条来访是同一次访问；同一标签页 60s 内重报则什么也不做。
   *   - 作品层：`works` 跨站融合。同一天最多 +1，无论从哪个站、哪个版本进入。
   *
   * 调用方只给一条来访消息，不再提供查重回调——查重和落库都要读库，
   * 把链路交给调用方拼，得到的就是一条谁也没测过的调用顺序。
   *
   * @param {Object} incoming 站点页采集的访问：
   *        {url, title, domain, matchedRule, tabId, timestamp, id?,
   *         favIconUrl?, description?, ogImage?, pageSignature?, pageFields?}
   * @returns {{ action:"drop"|"ignore"|"insert"|"update", reason?:string,
   *            record?:Object, existingRecord?:Object, work?:Object|null, ambiguous?:boolean,
   *            keys?:Array<{kind:string,value:string,confidence:string}>, extracted?:Object,
   *            adapter?:Object|null, parsed?:Object }}
   *          work 为 null 表示降级：记录照常存在，只是归不到作品。
   *          adapter / parsed 供适配器健康度判断「认下的适配器有没有解析出身份字段」。
   *          ambiguous 为 true 表示身份键指向多部作品，按 ADR-0002 不静默合并。
   */
  recordVisit(incoming) {
    // 访问发生的时刻由采集方给出；缺省才用本机时钟。
    // 这一条对两层计分都成立：访问层与作品层按同一个日期分桶。
    const ts = incoming.timestamp || now();
    const watchlist = this.sites.getWatchlist();

    // 1. 分组：适配器声明的镜像归同一组（label 只是显示名，不参与分组）
    const group = resolveGroup(incoming.matchedRule, incoming.domain, watchlist, this.adapters);

    // 2. 列表页：适配器声明过的列表页不产生访问、也不产生作品身份（ADR-0005）。
    // 判定看适配器的 `list` 声明，不看用户的 regexFilter——那是过滤器，位置是错的。
    if (isListPageUrl(this.adapters, incoming.url)) {
      return { action: "drop", reason: "list-page" };
    }

    // 3. 闸门 + 解析：同一个正则既决定「这一页算不算作品页」，也抠出作品身份
    if (group.rules.length > 0 && !matchesRegex(group.rules, incoming.title, incoming.url)) {
      // 这一页不是作品页，丢弃是有意的。但若适配器写错（正则改版失效），
      // 这里会静默丢历史——调用方靠健康度统计看到它（docs/adr/0003）。
      this._noteHealth({ action: "drop", reason: "no-rule-match" }, incoming.domain);
      return { action: "drop", reason: "no-rule-match" };
    }

    // 4. 作品身份键。拿不到任何键也照常往下走，只是后面归不到作品（降级而非丢弃）。
    const { extracted, keys, adapter, parsed } = identityKeysFor(
      incoming,
      watchlist,
      group.rules,
      this.adapters,
    );

    // 5. 同组同路径去重：镜像上的同一个页面是同一次访问
    const existing = this._findVisitByPath(group.domains, workPath(incoming.url,this.adapters));
    const item = this.library?.visit(incoming);

    // 6. 同一标签页 60s 内重报：还是那一次访问，什么都不做（不落库也不广播）
    if (isRepeatVisit(existing, incoming, ts)) {
      const ignored = {
        action: "ignore",
        existingRecord: existing,
        keys,
        extracted,
        adapter,
        parsed,
      };
      this._noteHealth(ignored, incoming.domain);
      return ignored;
    }

    // 7. 访问层当日计分：同路径已有访问 → 更新那一张，不新建
    const scored: any = existing ? computeDailyScore(existing, ts) : null;

    // 8. 作品归属 + 作品层当日计分
    const visit = this.works.recordWorkVisit({ keys, title: incoming.title, timestamp: ts });
    const workId = visit.work ? visit.work.id : null;
    // 适配器的命名捕获组抠出的**版本**随访问落库（来源 = 站点 + 版本）
    const edition = (extracted && (extracted as any).edition) || "";
    const outcome: any = {
      work: visit.work,
      ambiguous: visit.ambiguous,
      keys,
      extracted,
      adapter,
      parsed,
    };

    // 9. 落库
    if (existing) {
      const record = this.updateRecord(
        existing.id,
        {
          url: incoming.url,
          domain: incoming.domain,
          matchedRule: incoming.matchedRule,
          pinned: scored.newPinned,
          score: scored.newScore,
          timestamp: ts,
          updatedAt: scored.newUpdatedAt,
          workId,
          edition,
          site: group.key,
          // 回访没带页面采集（旧上报 / dwell-time）时不要把它抹掉：原始字段是历史事实。
          ...(incoming.pageSignature || incoming.pageFields
            ? {
                pageSignature: toJson(incoming.pageSignature, "[]"),
                pageFields: toJson(incoming.pageFields, "{}"),
              }
            : {}),
        },
        { emit: false },
      );
      // 这次回访把记录从旧作品上挪走了（适配器改版、或认出来的变成了另一部）：
      // 旧作品可能就此没有访问，跟着清掉，不留孤儿分数。
      if (existing.workId && existing.workId !== workId) this.works.sweepOrphans();
      this._noteHealth({ ...outcome, action: "update" }, incoming.domain);
      this._emitVisit({
        type: "recordUpdated",
        record,
        workId,
        previousWorkId: existing.workId,
      });
      return { action: "update", record, ...outcome };
    }

    const record = this.insertRecord(
      {
        id: incoming.id || uuid(),
        rating: item?.rating || 0,
        url: incoming.url,
        title: incoming.title || "",
        domain: incoming.domain,
        matchedRule: incoming.matchedRule,
        tabId: incoming.tabId || 0,
        timestamp: ts,
        favIconUrl: incoming.favIconUrl || "",
        description: incoming.description || "",
        ogImage: incoming.ogImage || "",
        workId,
        edition,
        site: group.key,
        pageSignature: incoming.pageSignature,
        pageFields: incoming.pageFields,
      },
      { emit: false },
    );
    this._noteHealth({ ...outcome, action: "insert" }, incoming.domain);
    this._emitVisit({ type: "recordAdded", record, workId });
    return { action: "insert", record, ...outcome };
  }

  /**
   * 一条访问落库后的**唯一**一次广播：访问、它所属作品的汇总行、被它离开的旧作品
   * （换了归属时）、以及最新的统计。渲染层靠这些就地更新统计、作品行与打开中的详情，
   * 不再回头拉整页。
   * ponytail: 只带受影响的作品行；渲染层并进已加载页，跨页重排留到下一次翻页。
   */
  _emitVisit({ type, record, workId, previousWorkId }: any) {
    const moved = previousWorkId && previousWorkId !== workId;
    this.emit(type, {
      record,
      work: workId ? this.works.getWorkRow(workId) : null,
      // 旧作品还在就带新行，已经被清掉（无访问）则为 null；渲染层据此删行。
      previousWork: moved ? this.works.getWorkRow(previousWorkId) : null,
      previousWorkId: moved ? previousWorkId : null,
      stats: this.getStats(),
      // 健康度随这唯一一条访问广播一起走：丢弃/去重没有这条广播时才单独推。
      health: this.getHealth(),
    });
  }

  /**
   * 同组里路径相同的那条访问。镜像站换域名不该产生第二条访问，所以只看路径。
   * @param {string[]} groupDomains
   * @param {string} path - extractPath(url)
   */
  _findVisitByPath(groupDomains, path) {
    if (!groupDomains || groupDomains.length === 0) return null;
    const rows = this.db.orm
      .select()
      .from(records)
      .where(inArray(records.matchedRule, groupDomains))
      .orderBy(desc(records.timestamp))
      .all();
    for (const r of rows) {
      if (workPath(r.url,this.adapters) === path) return r;
    }
    return null;
  }
}

export { VisitStore };
