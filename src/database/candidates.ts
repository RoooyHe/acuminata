import { workPathPattern, workUrlLike } from "../modules/catalog/hsck.ts";
// Candidates domain: 抓来还没排的条目（候选池）。
//
// 与 `recommendations` 分表（ADR-0005）：候选是**原始事实**——哪个站、哪个列表页、
// 抓到的原始字段；推荐是**排完序、带理由的结论**。分表之前只有推荐一张表，
// 而没有任何东西写它，所以推荐永远是空的。
//
// 表结构由 `drizzle/` 下的迁移建（见 schema.ts）。
//
// 同一地址重抓只更新（列表页会变），不产生第二条候选——地址是候选的自然键。

import { rankingTags, classifyTags, tagSummary } from "./tag-index.ts";
import { uuid, now } from "./ids.ts";
import { toJson } from "./json-column.ts";
import { fromJson } from "./json-column.ts";
import { getTableColumns, gt, eq, desc, and, count, like, inArray, sql, or } from "drizzle-orm";
import { catalog, catalogLists, candidates, watchStates } from "./schema.ts";

class CandidateStore {
  db: any;
  emit: any;

  library: any;
  constructor(db: any, { emit, library }: any = {}) {
    this.library = library;
    this.db = db;
    this.emit = emit || (() => {});
  }
  // Compute only when the user opens the report, not on every playback update.
  insights() {
    const counts = this.db.get(`SELECT count(*) AS total,
       count(*) FILTER(WHERE coalesce(authorEdit,authors)='[]') AS missingAuthors,
       count(*) FILTER(WHERE authorEdit IS NULL AND json_extract(evidence,'$.authors') LIKE '%待确认') AS review,
       count(*) FILTER(WHERE coalesce(tagEdit,tags)='[]') AS missingTags,
       count(*) FILTER(WHERE tagEdit IS NULL AND json_extract(evidence,'$.tags') LIKE '%推测') AS inferredTags,
       count(*) FILTER(WHERE tagEdit IS NULL AND tags!='[]' AND NOT EXISTS (SELECT 1 FROM json_each(catalog.tags) j WHERE instr(j.value,'·')=0)) AS markersOnly
       FROM catalog`);
    function top(db, kind: "authors" | "tags") {
      const source =
        kind === "authors" ? "coalesce(c.authorEdit,c.authors)" : "coalesce(c.tagEdit,c.tags)";
      const exclude =
        kind === "authors"
          ? "(c.authorEdit IS NOT NULL OR coalesce(json_extract(c.evidence,'$.authors'),'') NOT LIKE '%待确认')"
          : "1";
      return db.all(`SELECT j.value AS name, count(*) AS total, round(avg(nullif(c.rating,0)),1) AS stars,
        count(*) FILTER(WHERE c.rating>0) AS rated FROM catalog c,json_each(${source}) j WHERE ${exclude}
        GROUP BY j.value ORDER BY sum(CASE WHEN c.rating>0 THEN c.rating-3 ELSE 0 END) DESC,total DESC,name LIMIT 12`);
    }
    return { ...counts, authors: top(this.db, "authors"), tags: top(this.db, "tags") };
  }
  catalogPage({
    page,
    category,
    search,
    status = "",
    rating = 0,
    author = "",
    tag = "",
    quality = "",
    clean = false,
    facets = [] as { group: string; label: string }[],
  }) {
    const profile = this.library?.profile() || "default";
    const join = and(eq(catalog.identity, watchStates.identity), eq(watchStates.profile, profile));
    const authors = sql`coalesce(${catalog.authorEdit},${catalog.authors})`;
    const tags = sql`coalesce(${catalog.tagEdit},${catalog.tags})`;
    const state = sql`coalesce(${watchStates.status},'未看')`;
    const orm = this.db.orm;
    const labels = clean ? tagSummary(this.db, category) : undefined;
    const where = and(
      ...(clean
        ? facets.map(
            (t) =>
              sql`"catalog".rowid IN (SELECT rid FROM clean_labels WHERE kind=${t.group} AND label=${t.label})`,
          )
        : []),
      category
        ? inArray(
            catalog.url,
            orm
              .select({ url: catalogLists.url })
              .from(catalogLists)
              .where(eq(catalogLists.category, category)),
          )
        : undefined,
      search
        ? or(
            clean
              ? sql`"catalog".rowid IN (SELECT rid FROM clean_labels WHERE kind NOT IN ('时长','状态') AND instr(lower(label),lower(${search}))>0)`
              : undefined,
            Array.from(search).length >= 3 && !/[％%_]/.test(search)
              ? sql`"catalog".rowid IN (SELECT rowid FROM catalog_fts WHERE catalog_fts MATCH ${'"' + search.replaceAll('"', '""') + '"'})`
              : or(
                  ...[catalog.title, authors, tags].map((field) => like(field, "%" + search + "%")),
                ),
          )
        : undefined,
      quality === "仅来源标签"
        ? sql`${catalog.tagEdit} is null and ${catalog.tags}!='[]' and not exists(select 1 from json_each(${catalog.tags}) j where instr(j.value,'·')=0)`
        : quality === "Agent 补全"
          ? sql`((${catalog.authorEdit} IS NULL AND json_extract(${catalog.evidence},'$.authors') LIKE 'Agent %') OR (${catalog.tagEdit} IS NULL AND json_extract(${catalog.evidence},'$.tags') LIKE 'Agent %'))`
          : quality === "缺作者"
            ? eq(authors, "[]")
            : quality === "缺标签"
              ? eq(tags, "[]")
              : quality === "待确认作者"
                ? sql`${catalog.authorEdit} is null and json_extract(${catalog.evidence},'$.authors') LIKE '%待确认'`
                : quality === "推测标签"
                  ? sql`${catalog.tagEdit} is null and json_extract(${catalog.evidence},'$.tags') LIKE '%推测'`
                  : undefined,
      status ? eq(state, status) : undefined,
      rating === -1 ? gt(catalog.rating, 0) : rating ? eq(catalog.rating, rating) : undefined,
      author ? sql`exists(select 1 from json_each(${authors}) where value=${author})` : undefined,
      tag ? sql`exists(select 1 from json_each(${tags}) where value=${tag})` : undefined,
    );
    // Read the offset from the timestamp index alone, then join only this page.
    const categoryOnly =
      category &&
      !(clean && facets.length) &&
      !(search || status || rating || author || tag || quality);
    const window = categoryOnly
      ? sql`"catalog".url IN (SELECT url FROM catalog_lists WHERE category=${category} ORDER BY updatedAt DESC,url DESC LIMIT 50 OFFSET ${(page - 1) * 50})`
      : where === undefined
        ? sql`"catalog".rowid IN (SELECT rowid FROM catalog ORDER BY updatedAt DESC, rowid DESC LIMIT 50 OFFSET ${(page - 1) * 50})`
        : undefined;
    const rows = orm
      .select({ entry: catalog, status: state, manual: watchStates.manual })
      .from(catalog)
      .leftJoin(watchStates, join)
      .where(window ?? where)
      .orderBy(
        desc(catalog.updatedAt),
        categoryOnly ? desc(catalog.url) : sql`"catalog".rowid DESC`,
      )
      .limit(50)
      .offset(window ? 0 : (page - 1) * 50)
      .all();
    const links = orm
      .select()
      .from(catalogLists)
      .where(
        inArray(
          catalogLists.url,
          rows.map((r) => r.entry.url),
        ),
      )
      .all();
    return {
      ...(clean ? { labels } : {}),
      total: categoryOnly
        ? this.db.scalar("SELECT count(*) FROM catalog_lists WHERE category=?", [category])
        : status
          ? orm.select({ n: count() }).from(catalog).leftJoin(watchStates, join).where(where).get()
              .n
          : orm.select({ n: count() }).from(catalog).where(where).get().n,
      // Seek the next distinct category instead of walking every membership.
      categories: this.db
        .all(
          `WITH RECURSIVE names(name) AS (
         SELECT min(category) FROM catalog_lists UNION ALL
         SELECT (SELECT min(category) FROM catalog_lists WHERE category>names.name)
         FROM names WHERE name IS NOT NULL
      ) SELECT name FROM names WHERE name IS NOT NULL ORDER BY name`,
        )
        .map((r) => r.name),
      rows: rows.map(({ entry: r, status, manual }) => ({
        ...(clean ? { cleanTags: classifyTags(r).filter((t) => t.group !== "状态") } : {}),
        status,
        manual: !!manual,
        rating: r.rating,
        openUrl: this.library?.activeUrl(r.url) || r.url,
        authors: fromJson(r.authorEdit ?? r.authors, []),
        tags: fromJson(r.tagEdit ?? r.tags, []),
        authorSource: r.authorEdit !== null ? "手动" : fromJson(r.evidence, {}).authors || "",
        tagSource: r.tagEdit !== null ? "手动" : fromJson(r.evidence, {}).tags || "",
        url: r.url,
        title: r.title,
        domain: r.domain,
        duration: String(fromJson(r.fields, {})?.duration || ""),
        categories: links.filter((l) => l.url === r.url).map((l) => l.category),
      })),
    };
  }

  *rankingBatches() {
    const end = this.db.scalar("SELECT max(rowid) FROM candidates") || 0;
    let after = 0;
    while (after < end) {
      const batch = Array.from(this.rankingPage(after, end));
      if (!batch.length) break;
      after = batch[batch.length - 1].sequence;
      yield batch;
    }
  }
  *rankingPool() {
    for (const batch of this.rankingBatches()) yield* batch;
  }
  private *rankingPage(after: number, end: number) {
    const profile = this.library.profile();
    const query = this.db.orm
      .select({
        ...getTableColumns(candidates),
        sequence: sql`candidates.rowid`.as("sequence"),
        authors: catalog.authors,
        tags: catalog.tags,
        authorEdit: catalog.authorEdit,
        tagEdit: catalog.tagEdit,
        evidence: catalog.evidence,
        rating: catalog.rating,
        status: watchStates.status,
        manual: watchStates.manual,
      })
      .from(candidates)
      .leftJoin(catalog, eq(candidates.url, catalog.url))
      .leftJoin(
        watchStates,
        and(eq(watchStates.identity, catalog.identity), eq(watchStates.profile, profile)),
      );
    query
      .where(sql`candidates.rowid > ${after} AND candidates.rowid <= ${end}`)
      .orderBy(sql`candidates.rowid`)
      .limit(250);
    for (const row of this.db.iterateRows(query)) {
      yield {
        ...row,
        url: this.library.activeUrl(row.url),
        authors:
          row.authorEdit === null && fromJson(row.evidence, {}).authors?.endsWith("待确认")
            ? []
            : fromJson(row.authorEdit ?? row.authors, []),
        tags: rankingTags(row),
      };
    }
  }

  ratedEntries() {
    return this.db.orm
      .select()
      .from(catalog)
      .where(gt(catalog.rating, 0))
      .all()
      .map((row) => ({
        ...row,
        authors:
          row.authorEdit === null && fromJson(row.evidence, {}).authors?.endsWith("待确认")
            ? []
            : fromJson(row.authorEdit ?? row.authors, []),
        tags: rankingTags(row),
      }));
  }

  categoriesFor(urls: string[]) {
    return this.db.orm.select().from(catalogLists).where(inArray(catalogLists.url, urls)).all();
  }

  getCandidates(limit = 200) {
    return this.db.orm
      .select()
      .from(candidates)
      .orderBy(desc(candidates.createdAt))
      .limit(limit)
      .all()
      .map((row) => ({ ...row, url: this.library?.activeUrl(row.url) ?? row.url }));
  }

  /**
   * 一批列表页条目 → 候选。
   *
   * 条目来自 `src/injected/collect.js` 的 `collectListEntries`（抓取宿主在隐藏窗口里
   * 跑同一个函数），原始字段整份存下来，重排时不用再抓一次。
   *
   * @param {{adapterFile:string, listName:string, domain:string, matchedRule:string,
   *          groupLabel:string, entries:Array<Object>}} payload
   * @returns {{inserted:number, updated:number}}
   */
  importCandidates({ adapterFile, listName, domain, matchedRule, groupLabel, entries }) {
    const result = this.db.orm.transaction(() =>
      this.importPage({ adapterFile, listName, domain, matchedRule, groupLabel, entries }),
    );
    if (result.inserted || result.updated) this.emit("candidatesUpdated", result);
    return result;
  }

  mirrorSamples(domains: string[]) {
    const rows = this.db.orm
      .select({ url: catalog.url })
      .from(catalog)
      .where(
        and(
          inArray(catalog.domain, domains),
          sql`${catalog.title} != '' AND ${catalog.url} LIKE ${workUrlLike}`,
        ),
      )
      .orderBy(desc(catalog.updatedAt))
      .limit(12)
      .all();
    return [
      ...new Set<string>(
        rows.flatMap(({ url }) => {
          if (!URL.canParse(url)) return [];
          const link = new URL(url);
          return domains.includes(link.hostname) && workPathPattern.test(link.pathname)
            ? [link.pathname]
            : [];
        }),
      ),
    ].slice(0, 6);
  }

  catalogSize() {
    return this.db.scalar("SELECT count(*) FROM catalog");
  }
  mergeCatalogPage(payload, checkpoint) {
    const result = this.db.orm.transaction(() => {
      const lookup = this.db.sql.prepare(
        "SELECT fields, EXISTS(SELECT 1 FROM catalog_lists l WHERE l.url=c.url AND category=?) AS listed FROM catalog c WHERE identity=?",
      );
      let inserted = 0,
        updated = 0,
        unchanged = 0;
      const entries = payload.entries.filter((entry) => {
        const row = lookup.get(payload.listName, this.library.identity(entry.url));
        if (!row) inserted++;
        else if (
          !row.listed ||
          row.fields !==
            JSON.stringify({
              ...entry,
              // Identity already matched across mirrors. A host change alone isn't a metadata edit.
              url: fromJson(row.fields, {}).url || entry.url,
            })
        )
          updated++;
        else {
          unchanged++;
          return false;
        }
        return true;
      });
      if (entries.length) this.importPage({ ...payload, entries });
      const counts = { inserted, updated, unchanged };
      checkpoint(counts);
      return counts;
    });
    if (result.inserted || result.updated) this.emit("candidatesUpdated", result);
    return result;
  }

  private importPage({ adapterFile, listName, domain, matchedRule, groupLabel, entries }) {
    const ts = now();
    let inserted = 0;
    let updated = 0;
    for (const entry of entries || []) {
      let url = entry && entry.url;
      if (!url) continue; // 没有地址的条目不是候选
      const fields = toJson(entry, "{}");
      const values = { title: entry.title || "", fields, updatedAt: ts };
      const source = this.library?.upsert(url, entry.title, entry, true);
      if (source) {
        url = source.url;
        this.library.metadataStore.index(url, listName, source.changed);
      }
      if (!source)
        this.db.write(
          this.db.orm
            .insert(catalog)
            .values({ url, domain: domain || "", ...values })
            .onConflictDoUpdate({ target: catalog.url, set: values }),
        );
      if (listName)
        this.db.write(
          this.db.orm
            .insert(catalogLists)
            .values({ url: source?.url || url, category: listName })
            .onConflictDoNothing(),
        );
      const existing = this.db.orm
        .select({ id: candidates.id })
        .from(candidates)
        .where(eq(candidates.url, url))
        .get();
      if (existing) {
        this.db.write(
          this.db.orm
            .update(candidates)
            .set({ title: entry.title || "", fields, updatedAt: ts })
            .where(eq(candidates.id, existing.id)),
        );
        updated++;
      } else {
        this.db.write(
          this.db.orm.insert(candidates).values({
            id: uuid(),
            url,
            title: entry.title || "",
            domain: domain || "",
            matchedRule: matchedRule || "",
            groupLabel: groupLabel || matchedRule || "",
            adapterFile: adapterFile || "",
            listName: listName || "",
            fields,
            createdAt: ts,
            updatedAt: ts,
          }),
        );
        inserted++;
      }
    }

    return { inserted, updated };
  }

  removeCandidate(id) {
    this.db.write(this.db.orm.delete(candidates).where(eq(candidates.id, id)));
    this.emit("candidatesUpdated", { removed: 1 });
    return true;
  }

  clearCandidates() {
    this.db.write(this.db.orm.delete(candidates));
    this.emit("candidatesUpdated", { cleared: true });
    return true;
  }
}

export { CandidateStore };
