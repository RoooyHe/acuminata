// Works domain: the content itself, fused across sites. `works` is the surrogate
// key (docs/adr/0007); `work_keys` holds the identity keys that merge into it;
// `work_ambiguities` records the pairs that must not be silently merged (ADR-0002).
// Reads join `records` (a visit's workId), so a works test also needs that table.
// Testable with works + records: `WorkStore.schema(db)` + `VisitStore.schema(db)`.

import { preferredMirrorUrl, resolveWorkScore, identityKeysFor, mirrorGroupFor, siteKeyFor } from "../modules/works/cluster.ts";
import { KEY_KINDS, CONFIDENCE } from "../modules/works/identity.ts";

import { uuid, now } from "./ids.ts";
import { fromJson } from "./json-column.ts";
import {
  and,
  or,
  eq,
  gt,
  desc,
  inArray,
  isNull,
  exists,
  notExists,
  sql,
  getTableColumns,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { records, works, workKeys, workAmbiguities, localCopies } from "./schema.ts";

// 作品筛选的子查询里 records 要另起别名：外层的 count 查询没有 join 它。
const recordsInSubquery = alias(records, "r");

// 作品列表行的聚合 SELECT：getWorksPage 与 getWorkRow 共用，行形状只此一处。
// 来源按 `site`（适配器声明的镜像组的规范域名）聚合：同一站点的镜像只算一个来源；
// site 为空的老库退回 matchedRule。
const WORK_ROW_SELECT = {
  ...getTableColumns(works),
  visitCount: sql`COUNT(${records.id})`.as("visitCount"),
  lastVisitAt: sql`COALESCE(MAX(${records.timestamp}), 0)`.as("lastVisitAt"),
  sourceCount: sql`COUNT(DISTINCT COALESCE(${records.site}, ${records.matchedRule}))`.as(
    "sourceCount",
  ),
  siteRules:
    sql`COALESCE(GROUP_CONCAT(DISTINCT COALESCE(${records.site}, ${records.matchedRule})), '')`.as(
      "siteRules",
    ),
};

class WorkStore {
  adapters: any;
  db: any;
  emit: any;
  sites: any;

  constructor(db: any, { emit, sites, adapters }: any = {}) {
    this.db = db;
    this.emit = emit || (() => {});
    this.sites = sites;
    this.adapters = adapters;
  }
  /**
   * 删掉已经没有任何访问的作品——删除访问不该留下孤儿作品分数。
   * 写入路径（recordVisit / backfillWorks）必然给每部作品挂上至少一条访问，
   * 所以没有访问的作品只可能来自访问被删除，清掉它不丢任何历史。
   * 作品的键与歧义记录随作品一起清掉，不留悬空引用。
   * 条件写成子查询而不是先取 id：clearRecords 可能面对上万部作品，不走参数列表。
   */
  sweepOrphans() {
    const orphan = this.db.orm
      .select({ id: works.id })
      .from(works)
      .where(
        notExists(
          this.db.orm
            .select({ one: sql`1` })
            .from(records)
            .where(eq(records.workId, works.id)),
        ),
      );
    this.db.write(this.db.orm.delete(workKeys).where(inArray(workKeys.workId, orphan)));
    this.db.write(
      this.db.orm
        .delete(workAmbiguities)
        .where(or(inArray(workAmbiguities.workA, orphan), inArray(workAmbiguities.workB, orphan))),
    );
    this.db.write(this.db.orm.delete(works).where(inArray(works.id, orphan)));
  }

  /** 列表行的字段映射：聚合列 + 「有没有存到本机」。 */
  _workRowSelect() {
    return {
      ...WORK_ROW_SELECT,
      hasLocalCopy: exists(
        this.db.orm
          .select({ one: sql`1` })
          .from(workKeys)
          .innerJoin(
            localCopies,
            and(eq(localCopies.kind, workKeys.kind), eq(localCopies.value, workKeys.value)),
          )
          .where(eq(workKeys.workId, works.id)),
      ).as("hasLocalCopy"),
    };
  }

  getWork(id) {
    return this.db.orm.select().from(works).where(eq(works.id, id)).get() || null;
  }

  getWorkKeys(workId) {
    return this.db.orm
      .select({ kind: workKeys.kind, value: workKeys.value, confidence: workKeys.confidence })
      .from(workKeys)
      .where(eq(workKeys.workId, workId))
      .orderBy(workKeys.kind)
      .all();
  }

  getLocalCopy(workId) {
    return (
      this.db.orm
        .select({
          kind: localCopies.kind,
          value: localCopies.value,
          sourceUrl: localCopies.sourceUrl,
          directory: localCopies.directory,
          createdAt: localCopies.createdAt,
        })
        .from(localCopies)
        .innerJoin(
          workKeys,
          and(eq(workKeys.kind, localCopies.kind), eq(workKeys.value, localCopies.value)),
        )
        .where(eq(workKeys.workId, workId))
        .orderBy(desc(localCopies.createdAt))
        .limit(1)
        .get() || null
    );
  }

  markLocalCopy(workId, { sourceUrl, directory }) {
    const existing = this.getLocalCopy(workId);
    if (existing) return existing;
    const priority = ["code", "cover_hash", "synopsis"];
    const key = this.getWorkKeys(workId)
      .filter((k) => priority.includes(k.kind) && ["high", "medium"].includes(k.confidence))
      .sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind))[0];
    if (!key) return null;
    const copy = { kind: key.kind, value: key.value, sourceUrl, directory, createdAt: now() };
    this.db.write(this.db.orm.insert(localCopies).values(copy));
    return copy;
  }

  /** 兴趣画像用：已看过的作品与它们的分数（分数即偏好的强弱）。 */
  listScoredWorks() {
    return this.db.orm
      .select({ title: works.title, score: works.score })
      .from(works)
      .orderBy(desc(works.score))
      .all();
  }

  /** 排序用：全部作品身份键。候选撞上任何一个，就是「已经访问过」。 */
  listAllWorkKeys() {
    return this.db.orm.select({ kind: workKeys.kind, value: workKeys.value }).from(workKeys).all();
  }

  /**
   * 按身份键找出候选作品。返回**全部**命中的不同作品。
   * 返生 2 条以上意味着两件已存在的作品其实是同一部——按 ADR-0002，
   * 那是「误合」风险，应交给用户确认，不在这里静默合并。
   * @param {Array<{kind:string,value:string,confidence:string}>} keys
   * @param {"high"|"medium"|"low"} minConfidence
   * @returns {Array<Object>} works 行，去重
   */
  findWorksByKeys(keys: any, minConfidence = "medium") {
    const floor = CONFIDENCE[minConfidence];
    const usable = (keys || []).filter(
      (k) => KEY_KINDS.includes(k.kind) && k.value && CONFIDENCE[k.confidence] >= floor,
    );
    if (usable.length === 0) return [];

    const clauses = usable.map((k) => and(eq(workKeys.kind, k.kind), eq(workKeys.value, k.value)));

    return this.db.orm
      .selectDistinct(getTableColumns(works))
      .from(workKeys)
      .innerJoin(works, eq(works.id, workKeys.workId))
      .where(or(...clauses))
      .all();
  }

  /** 把一个身份键挂到作品上。已存在的（kind, value）不重复插入。 */
  linkWorkKeys(workId: string, keys: any) {
    const nowTs = now();
    let linked = 0;
    for (const k of keys || []) {
      if (!KEY_KINDS.includes(k.kind) || !k.value) continue;
      const existing = this.db.orm
        .select({ workId: workKeys.workId })
        .from(workKeys)
        .where(and(eq(workKeys.kind, k.kind), eq(workKeys.value, k.value)))
        .get();
      if (existing) {
        // 键值已被占用。同一作品：什么也不做；不同作品：那是需要用户裁决的冲突，不静默改指。
        continue;
      }
      this.db.write(
        this.db.orm.insert(workKeys).values({
          workId,
          kind: k.kind,
          value: k.value,
          confidence: k.confidence || "medium",
          createdAt: nowTs,
        }),
      );
      linked++;
    }
    return linked;
  }

  /**
   * 把「这批身份键里有些指向别的作品」的事实落库——那是需要用户裁决的歧义。
   * 判定在写入时做出并留痕（ADR-0002），不在读取时重新推断。
   * 只收参与合并的键（medium 及以上），与 recordWorkVisit 的 ambiguous 同源。
   */
  recordAmbiguities(workId: string, keys: any) {
    const nowTs = now();
    for (const k of keys || []) {
      if (!KEY_KINDS.includes(k.kind) || !k.value) continue;
      const owner = this.db.orm
        .select({ workId: workKeys.workId })
        .from(workKeys)
        .where(and(eq(workKeys.kind, k.kind), eq(workKeys.value, k.value)))
        .get();
      if (!owner || owner.workId === workId) continue;
      const [a, b] = [workId, owner.workId].sort();
      this.db.write(
        this.db.orm
          .insert(workAmbiguities)
          .values({ workA: a, workB: b, kind: k.kind, value: k.value, createdAt: nowTs })
          .onConflictDoNothing(),
      );
    }
  }

  /**
   * 一次访问落到作品上：找到就累加计分，找不到就建新的。
   * 计分是**作品层**的：同一天最多 +1，无论从哪个站、哪个版本进入。
   * @returns {{ work: Object|null, created: boolean, ambiguous: boolean }} work 为 null 表示降级（记录仍会存在）
   */
  recordWorkVisit({ keys, title, timestamp }: any = {}) {
    const ts = timestamp || now();

    // 只有高/中可信度的键才能归属作品。低可信度键（归一化标题）**不建也不合**：
    // 宁可拆、不可合（ADR-0002）。否则每次只有标题的访问都会新建一个空作品，
    // 而且那个作品连一个键都挂不上（键值已被上一个占用）。
    const usable = (keys || []).filter(
      (k) => KEY_KINDS.includes(k.kind) && k.value && CONFIDENCE[k.confidence] >= CONFIDENCE.medium,
    );
    if (usable.length === 0) {
      // 归属不到作品，但记录照常存在——降级而非丢弃。
      return { work: null, created: false, ambiguous: false };
    }

    const matches = this.findWorksByKeys(usable, "medium");
    const ambiguous = matches.length > 1;
    let work = matches[0] || null;
    let created = false;

    const scored = resolveWorkScore(work, ts);

    if (!work) {
      const id = uuid();
      this.db.write(
        this.db.orm.insert(works).values({
          id,
          title: title || "",
          score: scored.score,
          firstSeen: ts,
          createdAt: scored.createdAt,
          updatedAt: scored.updatedAt,
        }),
      );
      work = this.getWork(id);
      created = true;
    } else {
      this.db.write(
        this.db.orm
          .update(works)
          .set({
            score: scored.score,
            title: work.title || title || "",
            updatedAt: scored.updatedAt,
          })
          .where(eq(works.id, work.id)),
      );
      work = this.getWork(work.id);
    }

    // 判定已经做出（work 选定）。只有参与合并的键（usable）指向别的作品才算歧义；
    // 低可信度标题键不参与合并，与 ambiguous 同源。事实落库，界面才看得见。
    this.recordAmbiguities(work.id, usable);

    // 低可信度键（如归一化标题）也入库：它们不参与自动合并，但是待确认队列的种子。
    this.linkWorkKeys(work.id, keys);

    return { work, created, ambiguous };
  }

  /**
   * 分页读取作品，携带聚合字段（来源数、访问数、最近访问时间、站点集合）。
   * 聚合与筛选全部走 SQL：只读一页，不把全部作品读进内存。
   * @param {number} page 1 起
   * @param {number} pageSize
   * @param {{ site?: string, sort?: "score"|"recent" }} [options] site 为 watchlist 的站点标签；"all" 表示不限
   * @returns {{ works: Array<Object>, total: number, page: number, pageSize: number }}
   */
  getWorksPage(page = 1, pageSize = 50, options: any = {}) {
    const offset = (page - 1) * pageSize;
    const sort = options.sort === "recent" ? "recent" : "score";
    const rules = this.sites.rulesFor(options.site);

    let where;
    if (rules) {
      where = exists(
        this.db.orm
          .select({ one: sql`1` })
          .from(recordsInSubquery)
          .where(
            and(
              eq(recordsInSubquery.workId, works.id),
              inArray(recordsInSubquery.matchedRule, rules),
            ),
          ),
      );
    }

    const total = this.db.orm
      .select({ total: sql`COUNT(*)`.as("total") })
      .from(works)
      .where(where)
      .get().total;

    const orderBy =
      sort === "recent"
        ? [desc(sql`lastVisitAt`), desc(works.score)]
        : [desc(works.score), desc(sql`lastVisitAt`)];

    const rows = this.db.orm
      .select(this._workRowSelect())
      .from(works)
      .leftJoin(records, eq(records.workId, works.id))
      .where(where)
      .groupBy(works.id)
      .orderBy(...orderBy)
      .limit(pageSize)
      .offset(offset)
      .all();

    return { works: rows.map((row) => this._mapWorkRow(row)), total, page, pageSize };
  }

  /**
   * 单部作品的列表行（与 getWorksPage 的行同形），供一条访问落库后就地更新列表用。
   * @param {string} workId
   * @returns {Object|null}
   */
  getWorkRow(workId) {
    const row = this.db.orm
      .select(this._workRowSelect())
      .from(works)
      .leftJoin(records, eq(records.workId, works.id))
      .where(eq(works.id, workId))
      .groupBy(works.id)
      .get();
    return row ? this._mapWorkRow(row) : null;
  }

  /** 把聚合查询的一行转成列表行（站点列拆成数组）。 */
  _mapWorkRow(row) {
    const sites = row.siteRules ? row.siteRules.split(",") : [];
    delete row.siteRules;
    return { ...row, hasLocalCopy: !!row.hasLocalCopy, sites };
  }

  /**
   * 单部作品的详情：它的全部**来源**（站点 + 版本 + 最近地址）与全部**访问**。
   * 来源按 (站点, 版本) 分组——同名版本在不同站点上必须各占一行，不合并。
   * @param {string} workId
   * @returns {{ work: Object, sources: Array<Object>, visits: Array<Object> }|null} 作品不存在时 null
   */
  getWorkDetail(workId) {
    const work = this.getWork(workId);
    if (!work) return null;

    const visits = this.db.orm
      .select({
        id: records.id,
        url: records.url,
        title: records.title,
        domain: records.domain,
        site: records.site,
        matchedRule: records.matchedRule,
        timestamp: records.timestamp,
        dwellTime: records.dwellTime,
        pinned: records.pinned,
        score: records.score,
        edition: records.edition,
      })
      .from(records)
      .where(eq(records.workId, workId))
      .orderBy(desc(records.timestamp))
      .all();

    // 来源按**站点**（适配器声明的镜像组）+ 版本分组：镜像合成一个来源，
    // 最近地址取组里最近那一条。site 为空的老库退回 matchedRule。
    const source = sql`COALESCE(${records.site}, ${records.matchedRule})`;
    const sources = this.db.orm
      .select({
        siteRule: source.as("siteRule"),
        edition: records.edition,
        visitCount: sql`COUNT(*)`.as("visitCount"),
        lastVisitAt: sql`MAX(${records.timestamp})`.as("lastVisitAt"),
        // 相关子查询里的外层列要写全限定名：嵌入 SELECT 字段时 Drizzle 会把列名
        // 渲染成不带表名的，写不限定就会落到子查询自己的 r2 上。
        lastUrl: sql`(SELECT r2.url FROM records r2
                   WHERE r2.workId = records.workId
                     AND COALESCE(r2.site, r2.matchedRule) = COALESCE(records.site, records.matchedRule)
                     AND r2.edition = records.edition
                   ORDER BY r2.timestamp DESC LIMIT 1)`.as("lastUrl"),
      })
      .from(records)
      .where(eq(records.workId, workId))
      .groupBy(source, records.edition)
      .orderBy(desc(sql`lastVisitAt`))
      .all()
      .map(({ siteRule, ...s }) => ({ ...s, matchedRule: siteRule }));

    return { work, sources, visits, localCopy: this.getLocalCopy(workId) };
  }

  /**
   * 「这条访问该打开哪个地址」：镜像组（适配器声明的 `mirrors`）内
   * 优先使用包指定的域名，未指定时使用最近访问过的镜像域名。来源解析只此一处——IPC 层只把地址交给它，
   * 自己不查库、不拼分组。
   *
   * 只换域名、保留路径；认不出镜像组、组内只有一个域名、或地址解析不了时原样返回。
   * @param {string} url
   * @returns {string}
   */
  resolveOpenUrl(url) {
    try {
      const u = new URL(url);
      const watchlist = this.sites.getWatchlist();
      if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return url;
      const preferred = preferredMirrorUrl(url,this.adapters);
      if (preferred) return preferred;
      const entry = watchlist.find((w) => w.domain === u.hostname || u.hostname.endsWith("." + w.domain));
      if (!entry) return url;
      const domains = mirrorGroupFor(entry.domain, this.adapters);
      if (domains.length < 2) return url;
      const latest = this.db.orm
        .select({ domain: records.domain })
        .from(records)
        .where(inArray(records.matchedRule, domains))
        .orderBy(desc(records.timestamp))
        .limit(1)
        .get();
      if (!latest || !latest.domain) return url;
      u.hostname = latest.domain;
      return u.toString();
    } catch (e) {
      return url;
    }
  }

  /**
   * 歧义作品列表：同一批身份键指向了不同作品的那些对。
   * 只报告，不提供裁决 UI（本轮 out of scope）。
   * @returns {Array<{kind:string, value:string, createdAt:number,
   *   workA:{id:string,title:string}, workB:{id:string,title:string}}>}
   */
  getAmbiguousWorks() {
    const a = alias(works, "a");
    const b = alias(works, "b");
    return this.db.orm
      .select({
        kind: workAmbiguities.kind,
        value: workAmbiguities.value,
        createdAt: workAmbiguities.createdAt,
        aId: a.id,
        aTitle: a.title,
        bId: b.id,
        bTitle: b.title,
      })
      .from(workAmbiguities)
      .innerJoin(a, eq(a.id, workAmbiguities.workA))
      .innerJoin(b, eq(b.id, workAmbiguities.workB))
      .orderBy(desc(workAmbiguities.createdAt))
      .all()
      .map((r) => ({
        kind: r.kind,
        value: r.value,
        createdAt: r.createdAt,
        workA: { id: r.aId, title: r.aTitle },
        workB: { id: r.bId, title: r.bTitle },
      }));
  }

  /**
   * 历史回填：把已有访问归入作品（issue #6）。只处理未归属的访问
   * （workId IS NULL）。适配器改好后要重跑**全历史**（含已归属的），
   * 用 reparseWorks——它清空派生结果后走的就是这个方法。
   *
   * 与实时上报共用同一条身份解析（identityKeysFor）与归属（recordWorkVisit）
   * 代码路径，不存在第二套判定（docs/adr/0002）。
   *
   * 幂等靠两个已存在的不变量，而不是靠额外记账：
   *   - 只处理 workId IS NULL 的记录，已归属的永不被重算；
   *   - 用记录自己的 timestamp 作为判定时刻，所以重跑同一天的工作
   *     不会重复计分（recordWorkVisit → resolveWorkScore 当日不重复加）。
   * 中途失败或退出只留下「后面的还没处理」，再跑一次补齐，不产生重复或损坏。
   *
   * @param {{ onProgress?: Function, batchSize?: number, op?: "backfill"|"reparse" }} [options]
   *        onProgress({ processed, before, assigned, created, remaining }) 每批一次，
   *        before 为回填前的未归属数（与最终返回值同名，界面上一份数一个名字）
   * @returns {{ before:number, assigned:number, created:number, ambiguous:number, remaining:number }}
   */
  backfillWorks({ onProgress, batchSize = 200, op = "backfill", shouldCancel, taskId }: any = {}) {
    let cancelled = false;
    const watchlist = this.sites.getWatchlist();
    const total = this.db.orm
      .select({ total: sql`COUNT(*)`.as("total") })
      .from(records)
      .where(isNull(records.workId))
      .get().total;
    let assigned = 0;
    let created = 0;
    let ambiguous = 0;
    let processed = 0;

    // 键集分页：按 (timestamp, id) 游标前进。归不掉的记录留在原地，
    // 但游标照样跨过它们，所以不会死循环。
    let cursorTs = -1;
    let cursorId = "";
    for (;;) {
      const rows = this.db.orm
        .select({
          id: records.id,
          url: records.url,
          title: records.title,
          domain: records.domain,
          matchedRule: records.matchedRule,
          tabId: records.tabId,
          timestamp: records.timestamp,
          description: records.description,
          ogImage: records.ogImage,
          pageSignature: records.pageSignature,
          pageFields: records.pageFields,
        })
        .from(records)
        .where(
          and(
            isNull(records.workId),
            or(
              gt(records.timestamp, cursorTs),
              and(eq(records.timestamp, cursorTs), gt(records.id, cursorId)),
            ),
          ),
        )
        .orderBy(records.timestamp, records.id)
        .limit(batchSize)
        .all();
      if (rows.length === 0) break;

      for (const row of rows) {
        cursorTs = row.timestamp;
        cursorId = row.id;
        processed++;
        const { keys, extracted } = identityKeysFor(
          {
            ...row,
            // 存的是 JSON 文本；identityKeysFor 读的是数组 / 对象。
            pageSignature: fromJson(row.pageSignature, []),
            pageFields: fromJson(row.pageFields, {}),
          },
          watchlist,
          undefined,
          this.adapters,
        );
        const visit = this.recordWorkVisit({
          keys,
          title: row.title,
          timestamp: row.timestamp,
        });
        if (visit.ambiguous) ambiguous++;
        if (visit.created) created++;
        if (visit.work) {
          this.db.write(
            this.db.orm
              .update(records)
              .set({
                workId: visit.work.id,
                edition: (extracted && (extracted as any).edition) || "",
                site: siteKeyFor(row.domain, this.adapters),
              })
              .where(eq(records.id, row.id)),
          );
          assigned++;
        }
      }

      const progress = {
        processed,
        before: total,
        assigned,
        created,
        remaining: total - assigned,
      };
      this.emit("worksBackfilledProgress", { ...progress, op, taskId });
      if (onProgress) onProgress(progress);
      // 取消在两批之间生效：已经归属的不回滚，剩下的留在原地，重跑一次就补齐。
      if (shouldCancel && shouldCancel()) {
        cancelled = true;
        break;
      }
    }

    const result = {
      before: total,
      assigned,
      created,
      ambiguous,
      // 每条记录只被游标扫到一次，且要么归属要么原地不动，所以剩余数可以直接算出来。
      remaining: total - assigned,
      cancelled,
    };
    this.emit("worksBackfilled", { ...result, op, taskId });
    return result;
  }

  /**
   * 显式的重新解析（issue #27）：适配器改好后，把**已有访问**按当前适配器重跑一遍。
   *
   * 采集到的字段随访问存在 records.pageSignature / records.pageFields，`parse`
   * 因此是已存字段的纯函数（docs/adapters/template.md「重跑」）。重跑不改访问本身，
   * 只重算作品的派生结果：清空 workId / works / work_keys / work_ambiguities，再把每条
   * 访问交给与实时上报同一条 `identityKeysFor → recordWorkVisit` 通道——没有第二套解析。
   *
   * 与 backfillWorks 的区别：回填只补未归属的，重跑连已归属的一起重算——
   * 改一次适配器，全历史受益，不只是新访问。
   *
   * 重跑是**先清后建**：清空与重建之间没有事务。中途退出只会留下「派生结果已清、
   * 访问还在」的中间态——再跑一次就补齐，访问本身一条不少。
   *
   * @param {{ onProgress?: Function, batchSize?: number }} [options]
   * @returns {{ before:number, assigned:number, created:number, ambiguous:number, remaining:number }}
   */
  reparseWorks(options: any = {}) {
    this._clearWorkAttribution();
    return this.backfillWorks({ ...options, op: "reparse" });
  }

  /**
   * 清空作品的派生结果——访问一条不动，workId 归零。
   * works / work_keys / work_ambiguities 全部由 records 推导，所以可以整块重建：
   * 重跑会把它们按当前适配器重新算出来，歧义不会丢——用户的裁决存在 pending actions，
   * 不在这张表里。records.pageSignature / records.pageFields 是原始字段，不在清空之列。
   */
  _clearWorkAttribution() {
    this.db.write(this.db.orm.update(records).set({ workId: null, edition: "", site: null }));
    this.db.write(this.db.orm.delete(workAmbiguities));
    this.db.write(this.db.orm.delete(workKeys));
    this.db.write(this.db.orm.delete(works));
  }
}

export { WorkStore };
